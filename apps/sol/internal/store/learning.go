package store

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"github.com/apv022/sol/sdk/go/crdt"
	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/learn"
)

// Record keys. An id is "lesson", "lesson:activity" or "lesson:activity:question".
const (
	KeyInfo       = "i"  // Info
	KeyPlace      = "at" // Place
	KeyAnswer     = "q/" // learn.Answer
	KeyAssessment = "s/" // learn.Assessment
	KeyHandin     = "f/" // learn.Handin
	KeyDraft      = "d/" // Written
	KeyDone       = "m/" // true
	KeyViewed     = "v/" // true
	KeyReview     = "r/" // learn.Review
	KeyBookmark   = "b/" // Bookmark, by the place it marks
	KeyNote       = "n/" // Note, by its own id
)

// MaxValue is the most one record may hold. An entry holds 64 KiB.
const MaxValue = 48 << 10

const maxEntry = 56 << 10

// Info names the course the records belong to, so they mean something when the course is gone.
type Info struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

// Place is where the learner was.
type Place struct {
	Lesson   string `json:"l"`
	Activity string `json:"a,omitempty"`
}

// Written is what was typed for an assignment and not handed in yet.
type Written struct {
	Text string `json:"text,omitempty"`
	URL  string `json:"url,omitempty"`
	At   int64  `json:"at"`
}

// Bookmark marks a lesson or an activity.
type Bookmark struct {
	Label string `json:"label,omitempty"`
	At    int64  `json:"at"`
}

// Note is a note on a lesson, with the words it is about when some were chosen.
type Note struct {
	Lesson   string `json:"lesson"`
	Activity string `json:"activity,omitempty"`
	Quote    string `json:"quote,omitempty"`
	Text     string `json:"text,omitempty"`
	At       int64  `json:"at"`
}

type cell struct {
	val   json.RawMessage // nil when deleted
	stamp crdt.Stamp
}

type course struct {
	cells   map[string]cell
	reset   crdt.Stamp // everything before this is forgotten
	restart crdt.Stamp // progress before this is forgotten; bookmarks and notes stay
}

// progress reports whether a record is part of studying, rather than a mark or note the learner made.
func progress(k string) bool {
	return !strings.HasPrefix(k, KeyBookmark) && !strings.HasPrefix(k, KeyNote) && k != KeyInfo
}

func (c *course) get(k string) (json.RawMessage, bool) {
	v, ok := c.cells[k]
	if !ok || v.val == nil || !c.reset.Less(v.stamp) || progress(k) && !c.restart.Less(v.stamp) {
		return nil, false
	}
	return v.val, true
}

func (s *Store) takeLearning(b body, st crdt.Stamp) bool {
	if b.Key == "" || len(b.Key) > 400 {
		return false
	}
	c := s.records[b.Key]
	if c == nil {
		c = &course{cells: map[string]cell{}}
		s.records[b.Key] = c
	}
	switch b.Type {
	case "set":
		for k, v := range b.Set {
			if c.cells[k].stamp.Less(st) {
				if string(v) == "null" {
					v = nil
				}
				c.cells[k] = cell{v, st}
			}
		}
	case "reset":
		if c.reset.Less(st) {
			c.reset = st
		}
	case "restart":
		if c.restart.Less(st) {
			c.restart = st
		}
	default:
		return false
	}
	return true
}

// Values returns the live records of a course. The caller must not change them.
func (s *Store) Values(key string) map[string]json.RawMessage {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := map[string]json.RawMessage{}
	if c := s.records[key]; c != nil {
		for k := range c.cells {
			if v, ok := c.get(k); ok {
				out[k] = v
			}
		}
	}
	return out
}

// Studied is when the learner last did something in a course, in unix ms. 0 means never.
func (s *Store) Studied(key string) (first, last int64) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if c := s.records[key]; c != nil {
		for k, v := range c.cells {
			if _, ok := c.get(k); !ok || strings.HasPrefix(k, KeyBookmark) {
				continue
			}
			last = max(last, v.stamp.Wall)
			if first == 0 || v.stamp.Wall < first {
				first = v.stamp.Wall
			}
		}
	}
	return
}

// RecordKeys lists the courses there are records for.
func (s *Store) RecordKeys() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []string
	for k, c := range s.records {
		for x := range c.cells {
			if _, ok := c.get(x); ok {
				out = append(out, k)
				break
			}
		}
	}
	sort.Strings(out)
	return out
}

// Decode sorts records into what learn works with. A record that doesn't parse is left out.
func Decode(vals map[string]json.RawMessage) *learn.Records {
	r := learn.NewRecords()
	for k, v := range vals {
		id := k[strings.IndexByte(k, '/')+1:]
		switch k[:len(k)-len(id)] {
		case KeyAnswer:
			put(r.Answers, id, v)
		case KeyAssessment:
			put(r.Assessments, id, v)
		case KeyHandin:
			put(r.Handins, id, v)
		case KeyReview:
			put(r.Reviews, id, v)
		case KeyDone:
			put(r.Done, id, v)
		case KeyViewed:
			put(r.Viewed, id, v)
		}
	}
	return r
}

func put[T any](m map[string]T, k string, raw json.RawMessage) {
	var v T
	if json.Unmarshal(raw, &v) == nil {
		m[k] = v
	}
}

// Set is one record to write. A nil Value deletes it.
type Set map[string]any

// Write stores records of a course. What is already there is left out, so asking twice costs nothing.
func (s *Store) Write(ctx context.Context, key string, set Set) error {
	s.write.Lock()
	defer s.write.Unlock()
	return s.writeLocked(ctx, key, set)
}

func (s *Store) writeLocked(ctx context.Context, key string, set Set) error {
	have := s.Values(key)
	keys := make([]string, 0, len(set))
	raw := map[string]json.RawMessage{}
	for k, v := range set {
		if k == "" || len(k) > 1000 {
			return sol.Errorf("bad_request", "bad record name")
		}
		b, err := json.Marshal(v)
		if err != nil {
			return sol.Errorf("bad_request", err.Error())
		}
		if len(b) > MaxValue {
			return sol.Errorf("bad_request", fmt.Sprintf("that is too long to keep: %d KB, and one answer or note holds %d KB", len(b)>>10, MaxValue>>10))
		}
		old, ok := have[k]
		if string(b) == "null" && !ok || ok && string(old) == string(b) {
			continue
		}
		raw[k] = b
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for len(keys) > 0 {
		b, size := body{Type: "set", Key: key, Set: map[string]json.RawMessage{}}, len(key)+200
		dropped := map[string]bool{}
		for len(keys) > 0 {
			k := keys[0]
			refs, _ := sol.BlobRefs(have[k])
			n := len(k) + len(raw[k]) + 8 + 80*len(refs)
			if len(b.Set) > 0 && size+n > maxEntry {
				break
			}
			size += n
			b.Set[k] = raw[k]
			for _, h := range refs {
				dropped[h] = true
			}
			keys = keys[1:]
		}
		b.Release = s.lose(key, b.Set, dropped)
		if err := s.append(ctx, feedLearning, b); err != nil {
			return err
		}
	}
	return nil
}

// lose is which of the dropped blobs no live record needs once set is written.
func (s *Store) lose(key string, set map[string]json.RawMessage, dropped map[string]bool) []string {
	if len(dropped) == 0 {
		return nil
	}
	keep := map[string]bool{}
	note := func(v json.RawMessage) {
		refs, _ := sol.BlobRefs(v)
		for _, h := range refs {
			keep[h] = true
		}
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for ck, c := range s.records {
		for k := range c.cells {
			if _, ok := set[k]; ok && ck == key {
				continue
			}
			if v, ok := c.get(k); ok {
				note(v)
			}
		}
	}
	for _, v := range set {
		note(v)
	}
	var out []string
	for h := range dropped {
		if !keep[h] {
			out = append(out, h)
		}
	}
	sort.Strings(out)
	return out
}

// Reset forgets the progress in a course, and with all set its bookmarks and notes too.
func (s *Store) Reset(ctx context.Context, key string, all bool) error {
	s.write.Lock()
	defer s.write.Unlock()
	dropped, gone := map[string]bool{}, map[string]json.RawMessage{}
	for k, v := range s.Values(key) {
		if !all && !progress(k) {
			continue
		}
		refs, _ := sol.BlobRefs(v)
		for _, h := range refs {
			dropped[h] = true
		}
		gone[k] = json.RawMessage("null")
	}
	if len(gone) == 0 {
		return nil
	}
	t := "restart"
	if all {
		t = "reset"
	}
	return s.append(ctx, feedLearning, body{Type: t, Key: key, Release: s.lose(key, gone, dropped)})
}
