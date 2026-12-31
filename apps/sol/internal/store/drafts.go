package store

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/apv022/sol/sdk/go/crdt"
	"github.com/apv022/sol/sdk/go/sol"
)

// A draft is edited in a working copy on this device (a small JSON file that names its contents in the scratch folder)
// and checkpointed to the drafts feed as one blob: 20 seconds after the last change, at the latest two minutes after the
// first, when it is closed, and at the next start if the app stopped before that. A checkpoint releases the one it was
// made from. When two devices changed the same draft without seeing each other, both checkpoints stay: the newer one is
// the draft and the other one is listed beside it as a copy. Nothing is merged or lost.

// File is a file of a draft.
type File struct {
	Path      string `json:"path"`
	SHA256    string `json:"sha256"`
	Size      int64  `json:"size"`
	Kind      string `json:"kind,omitempty"` // text or binary
	MediaType string `json:"mediaType,omitempty"`
}

// Draft is a package being written.
type Draft struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Kind     string `json:"kind"`
	Valid    string `json:"valid"` // unchecked, valid or invalid
	Created  int64  `json:"created"`
	Updated  int64  `json:"updated"`
	Revision int64  `json:"revision"`
	// Doc is what the studio keeps besides the files. The store doesn't look into it.
	Doc      json.RawMessage `json:"doc,omitempty"`
	Files    []File          `json:"files,omitempty"`
	Original string          `json:"original,omitempty"` // the archive it was imported from, in the scratch folder
	// Copy is set for the other side of a draft that was changed on two devices at once.
	Copy bool `json:"copy,omitempty"`

	Base  string `json:"base,omitempty"` // the checkpoint this came from
	Dirty bool   `json:"dirty,omitempty"`
}

type checkpoint struct {
	id    string
	meta  Meta
	stamp crdt.Stamp
}

var draftID = regexp.MustCompile(`^[a-z0-9][a-z0-9~-]{0,80}$`)

const (
	maxDraft  = 600 << 20
	quiet     = 20 * time.Second
	atLatest  = 2 * time.Minute
	copyBytes = 8
)

func (s *Store) takeDraft(b body, st crdt.Stamp) bool {
	if b.Type != "draft" && b.Type != "drop" || !draftID.MatchString(b.Key) {
		return false
	}
	for _, h := range b.Release {
		if h != b.Blob {
			newest(s.let, h, st)
		}
	}
	if b.Type == "drop" {
		return true
	}
	if !sol.ValidHash(b.Blob) || b.Meta == nil {
		return false
	}
	if c := s.drafts[b.Blob]; c == nil || c.stamp.Less(st) {
		s.drafts[b.Blob] = &checkpoint{id: b.Key, meta: b.Meta.Clip(), stamp: st}
	}
	return true
}

func (s *Store) alive(blob string) *checkpoint {
	c := s.drafts[blob]
	if c == nil || !s.let[blob].Less(c.stamp) {
		return nil
	}
	return c
}

// heads returns the live checkpoints by the id they are shown under.
func (s *Store) heads() map[string]string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	by := map[string][]string{}
	for h := range s.drafts {
		if c := s.alive(h); c != nil {
			by[c.id] = append(by[c.id], h)
		}
	}
	out := map[string]string{}
	for id, hs := range by {
		sort.Slice(hs, func(i, j int) bool { return s.drafts[hs[j]].stamp.Less(s.drafts[hs[i]].stamp) })
		out[id] = hs[0]
		for _, h := range hs[1:] {
			out[copyID(id, h)] = h
		}
	}
	return out
}

// head is the checkpoint a draft id stands for now. The other side of a conflict keeps answering to its own id when the
// newer side is gone and it has become the only one.
func (s *Store) head(id string) string {
	heads := s.heads()
	if h := heads[id]; h != "" {
		return h
	}
	if main, short, ok := strings.Cut(id, "~"); ok {
		if h := heads[main]; strings.HasPrefix(h, "sha256:"+short) {
			return h
		}
	}
	return ""
}

func copyID(id, blob string) string {
	if i := strings.IndexByte(id, '~'); i > 0 {
		id = id[:i]
	}
	return id + "~" + strings.TrimPrefix(blob, "sha256:")[:copyBytes]
}

func (s *Store) draftPath(id string) string { return filepath.Join(s.dir, "drafts", id+".json") }

// local reads the working copy, if there is one.
func (s *Store) local(id string) (*Draft, error) {
	b, err := os.ReadFile(s.draftPath(id))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var d Draft
	if err := json.Unmarshal(b, &d); err != nil || d.ID != id {
		// Keep the broken file for a person to look at and go on without it.
		_ = os.Rename(s.draftPath(id), s.draftPath(id)+".broken")
		return nil, nil
	}
	return &d, nil
}

func (s *Store) locals() map[string]*Draft {
	out := map[string]*Draft{}
	names, _ := filepath.Glob(filepath.Join(s.dir, "drafts", "*.json"))
	for _, n := range names {
		id := strings.TrimSuffix(filepath.Base(n), ".json")
		if d, err := s.local(id); err == nil && d != nil {
			out[id] = d
		}
	}
	return out
}

// Drafts lists the drafts, newest first, without their contents.
func (s *Store) Drafts() []Draft {
	s.draftMu.Lock()
	defer s.draftMu.Unlock()
	heads, mine := s.heads(), s.locals()
	out := []Draft{}
	for id, h := range heads {
		if d := mine[id]; d != nil && (d.Dirty || d.Base == h) {
			continue
		}
		s.mu.RLock()
		c := *s.drafts[h]
		s.mu.RUnlock()
		out = append(out, Draft{ID: id, Title: c.meta.Title, Kind: c.meta.Kind, Valid: c.meta.Level, Updated: c.stamp.Wall, Copy: id != c.id || strings.Contains(id, "~")})
	}
	for id, d := range mine {
		if !d.Dirty && heads[id] != d.Base {
			if heads[id] == "" { // deleted on another device
				_ = os.Remove(s.draftPath(id))
			}
			continue
		}
		d.Doc, d.Files, d.Copy = nil, nil, strings.Contains(id, "~")
		out = append(out, *d)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].Updated > out[j].Updated || out[i].Updated == out[j].Updated && out[i].ID < out[j].ID
	})
	return out
}

// Draft opens a draft. A newer checkpoint from another device replaces a working copy without changes of its own.
func (s *Store) Draft(ctx context.Context, id string) (*Draft, error) {
	if !draftID.MatchString(id) {
		return nil, sol.Errorf("not_found", "no such draft")
	}
	s.draftMu.Lock()
	defer s.draftMu.Unlock()
	return s.draftLocked(ctx, id)
}

func (s *Store) draftLocked(ctx context.Context, id string) (*Draft, error) {
	d, err := s.local(id)
	if err != nil {
		return nil, err
	}
	head := s.head(id)
	if d != nil && (d.Dirty || head == d.Base) {
		if missing := s.Missing(d.sums()); len(missing) == 0 {
			return d, nil
		} else if d.Dirty || head == "" {
			return nil, sol.Errorf("unavailable", "some files of this draft are missing on this device")
		}
	}
	if head == "" {
		return nil, sol.Errorf("not_found", "no such draft")
	}
	b, err := s.ReadBlob(ctx, head, "", maxDraft)
	if err != nil {
		return nil, err
	}
	if d, err = s.unpackDraft(b); err != nil {
		return nil, err
	}
	d.ID, d.Base, d.Dirty = id, head, false
	return d, s.saveLocal(d)
}

func (d *Draft) sums() []string {
	out := make([]string, 0, len(d.Files)+1)
	for _, f := range d.Files {
		out = append(out, f.SHA256)
	}
	if d.Original != "" {
		out = append(out, d.Original)
	}
	return out
}

func (s *Store) saveLocal(d *Draft) error {
	b, err := json.Marshal(d)
	if err != nil {
		return err
	}
	return writeFile(s.draftPath(d.ID), b)
}

// SaveDraft stores a working copy. revision is the one the change was made on: if the draft moved on meanwhile, it fails
// with conflict and changes nothing, also when it was deleted. Pass a negative revision for a new draft or to save regardless.
func (s *Store) SaveDraft(ctx context.Context, d Draft, revision int64) (*Draft, error) {
	if !draftID.MatchString(d.ID) {
		return nil, sol.Errorf("bad_request", "bad draft id")
	}
	if len(d.Files) > 5000 {
		return nil, sol.Errorf("bad_request", "too many files")
	}
	s.draftMu.Lock()
	defer s.draftMu.Unlock()
	if missing := s.Missing(d.sums()); len(missing) > 0 {
		return nil, sol.Errorf("conflict", "send the files first")
	}
	old, err := s.draftLocked(ctx, d.ID)
	if err != nil && !errors.Is(err, sol.ErrNotFound) {
		return nil, err
	}
	now := s.Now().UnixMilli()
	d.Base, d.Created = "", now
	if old != nil {
		if revision >= 0 && old.Revision != revision {
			return nil, sol.Errorf("conflict", "this draft was changed somewhere else")
		}
		d.Base, d.Created, d.Revision = old.Base, old.Created, old.Revision+1
	} else if revision > 0 {
		return nil, sol.Errorf("conflict", "this draft was deleted meanwhile")
	} else {
		d.Revision = 1
	}
	d.Updated, d.Dirty, d.Copy = now, true, false
	if err := s.saveLocal(&d); err != nil {
		return nil, err
	}
	s.schedule(d.ID)
	if s.live {
		s.tell(Change{Kind: "drafts"})
	}
	return &d, nil
}

// schedule asks for a checkpoint once it has been quiet for a while.
func (s *Store) schedule(id string) {
	first := time.Now()
	if d := s.locals()[id]; d != nil {
		if p, err := os.Stat(s.draftPath(id) + ".since"); err == nil {
			first = p.ModTime()
		} else {
			_ = os.WriteFile(s.draftPath(id)+".since", nil, 0o600)
		}
	}
	wait := min(quiet, max(time.Until(first.Add(atLatest)), 0))
	if t := s.timers[id]; t != nil {
		t.Stop()
	}
	s.timers[id] = time.AfterFunc(wait, func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		if err := s.Checkpoint(ctx, id); err != nil {
			log.Printf("theoria: keeping a draft: %v", err)
		}
	})
}

// Checkpoint puts the working copy into the drafts feed, for the person's other devices.
func (s *Store) Checkpoint(ctx context.Context, id string) error {
	s.draftMu.Lock()
	defer s.draftMu.Unlock()
	d, err := s.local(id)
	if err != nil || d == nil || !d.Dirty {
		return err
	}
	if t := s.timers[id]; t != nil {
		t.Stop()
		delete(s.timers, id)
	}
	pack, err := s.packDraft(d)
	if err != nil {
		return err
	}
	s.write.Lock()
	defer s.write.Unlock()
	info, err := s.api.PutBlob(ctx, bytes.NewReader(pack), "theoria-draft.zip")
	if err != nil {
		return err
	}
	if info.Hash != d.Base {
		// The listing on other devices shows whether it validated; Level has no other use for a draft.
		b := body{Type: "draft", Key: id, Blob: info.Hash, Meta: &Meta{Title: d.Title, Kind: d.Kind, Level: d.Valid, Size: info.Size}}
		if d.Base != "" {
			b.Release = []string{d.Base}
		}
		if err := s.append(ctx, feedDrafts, b); err != nil {
			return err
		}
	}
	d.Base, d.Dirty = info.Hash, false
	_ = os.Remove(s.draftPath(id) + ".since")
	return s.saveLocal(d)
}

// DeleteDraft removes a draft everywhere.
func (s *Store) DeleteDraft(ctx context.Context, id string) error {
	s.draftMu.Lock()
	defer s.draftMu.Unlock()
	d, err := s.local(id)
	if err != nil {
		return err
	}
	head := s.head(id)
	if d == nil && head == "" {
		return sol.Errorf("not_found", "no such draft")
	}
	if t := s.timers[id]; t != nil {
		t.Stop()
		delete(s.timers, id)
	}
	if head != "" {
		s.write.Lock()
		err = s.append(ctx, feedDrafts, body{Type: "drop", Key: id, Release: []string{head}})
		s.write.Unlock()
		if err != nil {
			return err
		}
	}
	_ = os.Remove(s.draftPath(id) + ".since")
	if err := os.Remove(s.draftPath(id)); err != nil && !os.IsNotExist(err) {
		return err
	}
	s.tell(Change{Kind: "drafts"})
	return nil
}

// resumeDrafts makes the checkpoints an earlier run didn't get to, and tidies the scratch folder.
func (s *Store) resumeDrafts(ctx context.Context) {
	s.draftMu.Lock()
	used := map[string]bool{}
	for id, d := range s.locals() {
		for _, h := range d.sums() {
			used[h] = true
		}
		if d.Dirty {
			s.schedule(id)
		}
	}
	s.cleanScratch(used)
	s.draftMu.Unlock()
}

const draftFormat = "theoria-draft/1"

// packDraft makes the checkpoint: a zip with draft.json and the files. The same draft gives the same bytes.
func (s *Store) packDraft(d *Draft) ([]byte, error) {
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	add := func(name string, b []byte) error {
		w, err := z.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)})
		if err == nil {
			_, err = w.Write(b)
		}
		return err
	}
	c := *d
	c.Base, c.Dirty, c.Copy = "", false, false
	head, err := json.Marshal(struct {
		Format string `json:"format"`
		Draft
	}{draftFormat, c})
	if err != nil {
		return nil, err
	}
	if err := add("draft.json", head); err != nil {
		return nil, err
	}
	done := map[string]bool{}
	for _, h := range d.sums() {
		if done[h] {
			continue
		}
		done[h] = true
		b, err := s.Kept(h)
		if err != nil {
			return nil, err
		}
		if err := add("files/"+h, b); err != nil {
			return nil, err
		}
	}
	err = z.Close()
	return out.Bytes(), err
}

func (s *Store) unpackDraft(b []byte) (*Draft, error) {
	z, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		return nil, err
	}
	var d struct {
		Format string `json:"format"`
		Draft
	}
	for _, f := range z.File {
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		c, err := readAll(rc, maxDraft)
		rc.Close()
		if err != nil {
			return nil, err
		}
		if f.Name == "draft.json" {
			if err := json.Unmarshal(c, &d); err != nil {
				return nil, err
			}
		} else if _, err := s.Keep(c); err != nil {
			return nil, err
		}
	}
	if d.Format != draftFormat {
		return nil, sol.Errorf("bad_request", "this draft was saved by a newer version of Theoria")
	}
	if len(s.Missing(d.sums())) > 0 {
		return nil, sol.Errorf("bad_request", "the saved draft is incomplete")
	}
	return &d.Draft, nil
}
