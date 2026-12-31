// Package store keeps what Theoria remembers in Sol: which courses are in the library, what the learner did, what is
// shared with whom, and drafts. Everything is an append-only event in one of this app's private feeds, or a blob an
// event names. State is those events merged, so every device of the same person ends up with the same thing in whatever
// order they arrive.
//
// Feeds:
//
//	library           courses: put, use (choose a version), remove
//	learning          answers, scores, bookmarks, notes and reviews; never shared
//	drafts            checkpoints of drafts made in the studio
//	shared.<person>   what one contact may take, shared with that contact only
//
// The rule for every value is the same: the write with the newest stamp wins. A stamp is a hybrid logical clock
// reading, with the device as the tiebreak. The device comes from the signed entry and not from the body.
package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/apv022/sol/sdk/go/crdt"
	"github.com/apv022/sol/sdk/go/sol"
)

// App is this app's id in Sol.
const App = "theoria"

// Feed names.
const (
	feedLibrary  = "library"
	feedLearning = "learning"
	feedDrafts   = "drafts"
	feedShared   = "shared."
)

// ErrNotFound is returned for a course, draft or record that isn't there.
var ErrNotFound = sol.Errorf("not_found", "not in your library")

// Change tells a listener what moved. Course is the course key, or "" when it isn't about one course.
type Change struct {
	Kind   string `json:"kind"`             // library, learning, drafts, shares, people
	Course string `json:"course,omitempty"` // or the draft
	// Remote is set when another device or person did it.
	Remote bool `json:"remote,omitempty"`
}

// Store is the merged state and the way to change it.
type Store struct {
	api   sol.API
	who   sol.WhoAmI
	dir   string
	clock *crdt.Clock

	write sync.Mutex // one change at a time, so a decision and its event belong together
	mu    sync.RWMutex
	pos   map[string]uint64 // feed address to the next position to read

	items    map[string]*item
	records  map[string]*course
	offers   map[string]map[string]*offer // mine, by person
	received map[string]map[string]*offer // theirs, by person
	drafts   map[string]*checkpoint       // by blob
	let      map[string]crdt.Stamp        // when a draft blob was replaced or dropped
	skipped  int                          // entries that made no sense
	live     bool

	draftMu sync.Mutex // the working copies on disk
	timers  map[string]*time.Timer

	subsMu sync.Mutex
	subs   map[chan Change]bool

	// Now is the clock for dates people see. Tests may replace it.
	Now func() time.Time
}

// Open reads every feed and starts following them. It returns once the state is complete. dir is the app's own folder.
func Open(ctx context.Context, api sol.API, dir string) (*Store, error) {
	who, err := api.WhoAmI(ctx)
	if err != nil {
		return nil, err
	}
	if dir == "" {
		return nil, errors.New("no folder for the app's own files (SOL_APP_DATA)")
	}
	for _, d := range []string{"cas", "drafts"} {
		if err := os.MkdirAll(filepath.Join(dir, d), 0o700); err != nil {
			return nil, err
		}
	}
	s := &Store{api: api, who: who, dir: dir, clock: crdt.NewClock(who.Device.ID), pos: map[string]uint64{},
		items: map[string]*item{}, records: map[string]*course{}, offers: map[string]map[string]*offer{}, received: map[string]map[string]*offer{},
		drafts: map[string]*checkpoint{}, let: map[string]crdt.Stamp{}, timers: map[string]*time.Timer{}, subs: map[chan Change]bool{}, Now: time.Now}
	// Subscribe first and read afterwards: an entry can then arrive twice, which does nothing, but never be missed.
	ev, err := api.Events(ctx, sol.EventOptions{People: true})
	if err != nil {
		return nil, err
	}
	feeds, err := api.Feeds(ctx, "")
	if err != nil {
		return nil, err
	}
	for _, f := range feeds {
		if err := s.catchUp(ctx, f.Feed); err != nil {
			return nil, err
		}
	}
	s.live = true
	go s.follow(ctx, ev)
	s.resumeDrafts(ctx)
	return s, nil
}

// Me is who this is.
func (s *Store) Me() sol.WhoAmI { return s.who }

// API is the connection to Sol.
func (s *Store) API() sol.API { return s.api }

// Skipped is how many entries could not be read. They stay in the feed and change nothing.
func (s *Store) Skipped() int { s.mu.RLock(); defer s.mu.RUnlock(); return s.skipped }

func (s *Store) follow(ctx context.Context, ev <-chan sol.Event) {
	for {
		for e := range ev {
			switch e.Type {
			case sol.EventEntry:
				if e.Entry != nil {
					s.take(*e.Entry)
				}
			case sol.EventFeed:
				if e.Feed == nil {
					continue
				}
				if e.Feed.Readable {
					if err := s.catchUp(ctx, e.Feed.Feed); err != nil && ctx.Err() == nil {
						log.Printf("theoria: reading %s: %v", feedName(e.Feed.Feed), err)
					}
				} else {
					s.forget(e.Feed.Feed)
				}
			case sol.EventPerson:
				s.tell(Change{Kind: "people"})
			case sol.EventError:
				log.Printf("theoria: events stopped: %s", e.Err)
			}
		}
		// The stream only ends for good when Sol refused it. Start again and read what was missed.
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(2 * time.Second):
			}
			var err error
			if ev, err = s.api.Events(ctx, sol.EventOptions{People: true}); err == nil {
				break
			}
		}
		feeds, err := s.api.Feeds(ctx, "")
		for _, f := range feeds {
			if err == nil {
				err = s.catchUp(ctx, f.Feed)
			}
		}
		if err != nil && ctx.Err() == nil {
			log.Printf("theoria: catching up: %v", err)
		}
	}
}

func feedName(addr string) string { return addr[strings.LastIndexByte(addr, '/')+1:] }

func (s *Store) catchUp(ctx context.Context, addr string) error {
	const page = 2000
	for {
		s.mu.RLock()
		from := max(s.pos[addr], 1)
		s.mu.RUnlock()
		es, err := s.api.Read(ctx, addr, from, page)
		if err != nil {
			if errors.Is(err, sol.ErrNotFound) || errors.Is(err, sol.ErrForbidden) {
				return nil // no longer shared
			}
			return err
		}
		for _, e := range es {
			s.take(e)
			s.mu.Lock()
			s.pos[addr] = max(s.pos[addr], e.Pos+1)
			s.mu.Unlock()
		}
		if len(es) < page {
			return nil
		}
	}
}

// body is every event. Unknown fields and unknown types are left alone, so a newer version of the app on another device
// does no harm here.
type body struct {
	Type  string    `json:"t"`
	Key   string    `json:"k,omitempty"`
	Stamp [2]uint64 `json:"s"`

	Blob   string `json:"blob,omitempty"`
	Meta   *Meta  `json:"meta,omitempty"`
	Origin string `json:"origin,omitempty"`
	From   string `json:"from,omitempty"`

	Set map[string]json.RawMessage `json:"o,omitempty"`

	Release []string `json:"release,omitempty"`
}

func stampOf(b body, device string) crdt.Stamp {
	return crdt.Stamp{Wall: int64(b.Stamp[0]), Counter: uint32(b.Stamp[1]), Device: device}
}

// maxAhead is how far in the future a stamp may lie. A device with a broken clock must not win every later write.
const maxAhead = 10 * 365 * 24 * time.Hour

// take folds one entry in. The same entry twice changes nothing.
func (s *Store) take(e sol.Entry) {
	owner, app, name, err := sol.ParseAddress(e.Feed)
	if err != nil || app != App {
		return
	}
	mine := owner == s.who.Person.ID
	if !mine && name != feedShared+s.who.Person.ID {
		return // a contact's other feeds are not addressed to me
	}
	var b body
	bad := json.Unmarshal(e.Body, &b) != nil || b.Stamp[0] == 0 || b.Stamp[0] > uint64(time.Now().Add(maxAhead).UnixMilli())
	st := stampOf(b, e.Device)
	var ch Change
	s.mu.Lock()
	if !bad {
		if mine {
			s.clock.Observe(st)
		}
		switch {
		case !mine:
			bad = !s.takeOffer(s.received, owner, b, st)
			ch.Kind = "shares"
		case name == feedLibrary:
			bad = !s.takeLibrary(b, st)
			ch = Change{Kind: "library", Course: b.Key}
		case name == feedLearning:
			bad = !s.takeLearning(b, st)
			ch = Change{Kind: "learning", Course: b.Key}
		case name == feedDrafts:
			bad = !s.takeDraft(b, st)
			ch = Change{Kind: "drafts", Course: b.Key}
		case strings.HasPrefix(name, feedShared):
			bad = !s.takeOffer(s.offers, name[len(feedShared):], b, st)
			ch.Kind = "shares"
		default:
			s.mu.Unlock()
			return
		}
	}
	if bad {
		s.skipped++
	}
	live := s.live
	s.mu.Unlock()
	if live && ch.Kind != "" {
		ch.Remote = !mine || e.Device != s.who.Device.ID
		s.tell(ch)
	}
}

// forget drops what a contact no longer shares.
func (s *Store) forget(addr string) {
	owner, _, _, err := sol.ParseAddress(addr)
	if err != nil || owner == s.who.Person.ID {
		return
	}
	s.mu.Lock()
	delete(s.received, owner)
	delete(s.pos, addr)
	s.mu.Unlock()
	s.tell(Change{Kind: "shares", Remote: true})
}

// append writes one event and folds it in. Call it with s.write held.
func (s *Store) append(ctx context.Context, feed string, b body) error {
	st := s.clock.Now()
	b.Stamp = [2]uint64{uint64(st.Wall), uint64(st.Counter)}
	e, err := s.api.Append(ctx, feed, b)
	if err != nil {
		return err
	}
	s.take(e)
	return nil
}

func (s *Store) tell(c Change) {
	s.subsMu.Lock()
	defer s.subsMu.Unlock()
	for ch := range s.subs {
		select {
		case ch <- c:
		default: // a listener this far behind reloads everything anyway
		}
	}
}

// Changes sends a Change for everything that happens until ctx ends.
func (s *Store) Changes(ctx context.Context) <-chan Change {
	ch := make(chan Change, 256)
	s.subsMu.Lock()
	s.subs[ch] = true
	s.subsMu.Unlock()
	go func() {
		<-ctx.Done()
		s.subsMu.Lock()
		delete(s.subs, ch)
		s.subsMu.Unlock()
	}()
	return ch
}

// Blob opens a blob of mine, or of a contact when from is set.
func (s *Store) Blob(ctx context.Context, hash, from string) (*Blob, error) {
	st, err := s.api.StatBlob(ctx, hash, sol.BlobOptions{From: from})
	if err != nil {
		return nil, err
	}
	return &Blob{ctx: ctx, api: s.api, hash: hash, from: from, size: st.Size}, nil
}

// ReadBlob reads a whole blob of at most limit bytes.
func (s *Store) ReadBlob(ctx context.Context, hash, from string, limit int64) ([]byte, error) {
	rc, err := s.api.GetBlob(ctx, hash, sol.BlobOptions{From: from})
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err == nil && int64(len(b)) > limit {
		err = fmt.Errorf("larger than %d MB", limit>>20)
	}
	return b, err
}

// Blob reads a Sol blob at any place without holding all of it.
type Blob struct {
	ctx        context.Context
	api        sol.API
	hash, from string
	size, at   int64
	body       io.ReadCloser
}

// Size is the blob's length.
func (b *Blob) Size() int64 { return b.size }

// Close ends the read in progress.
func (b *Blob) Close() error {
	if b.body != nil {
		_ = b.body.Close()
		b.body = nil
	}
	return nil
}

// Read implements io.Reader.
func (b *Blob) Read(p []byte) (int, error) {
	if b.at >= b.size {
		return 0, io.EOF
	}
	if b.body == nil {
		rc, err := b.api.GetBlob(b.ctx, b.hash, sol.BlobOptions{From: b.from, Offset: b.at})
		if err != nil {
			return 0, err
		}
		b.body = rc
	}
	n, err := b.body.Read(p)
	b.at += int64(n)
	return n, err
}

// Seek implements io.Seeker.
func (b *Blob) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		off += b.at
	case io.SeekEnd:
		off += b.size
	}
	if off < 0 {
		return 0, errors.New("before the start")
	}
	if off != b.at {
		_ = b.Close()
		b.at = off
	}
	return off, nil
}

// ReadAt implements io.ReaderAt with a request of its own, so a zip can be read in place.
func (b *Blob) ReadAt(p []byte, off int64) (int, error) {
	if off >= b.size {
		return 0, io.EOF
	}
	short := off+int64(len(p)) > b.size
	if short {
		p = p[:b.size-off]
	}
	if len(p) == 0 {
		return 0, io.EOF
	}
	rc, err := b.api.GetBlob(b.ctx, b.hash, sol.BlobOptions{From: b.from, Offset: off, Length: int64(len(p))})
	if err != nil {
		return 0, err
	}
	defer rc.Close()
	n, err := io.ReadFull(rc, p)
	if err == nil && short {
		err = io.EOF
	}
	return n, err
}
