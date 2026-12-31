package store

import (
	"bytes"
	"context"
	"encoding/json"
	"sort"
	"strings"

	"github.com/apv022/sol/sdk/go/crdt"
	"github.com/apv022/sol/sdk/go/sol"
)

// Meta describes one version of a course. It is what the library shows without opening the package.
type Meta struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Kind        string   `json:"kind"`
	Version     string   `json:"version"`
	MCF         string   `json:"mcf"`
	Language    string   `json:"language,omitempty"`
	Description string   `json:"description,omitempty"`
	Authors     []string `json:"authors,omitempty"`
	Subjects    []string `json:"subjects,omitempty"`
	Keywords    []string `json:"keywords,omitempty"`
	License     string   `json:"license,omitempty"`
	Level       string   `json:"level,omitempty"`
	Duration    string   `json:"duration,omitempty"`
	Cover       string   `json:"cover,omitempty"` // path in the package
	Lessons     int      `json:"lessons"`
	Activities  int      `json:"activities"`
	Questions   int      `json:"questions"`
	Size        int64    `json:"size"`
	File        string   `json:"file,omitempty"`
}

func clip(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n-1]) + "…"
}

func clipAll(in []string, count, n int) []string {
	if len(in) > count {
		in = in[:count]
	}
	out := make([]string, 0, len(in))
	for _, s := range in {
		out = append(out, clip(s, n))
	}
	return out
}

// Clip keeps a Meta well under the size of a feed entry, whatever the package says.
func (m Meta) Clip() Meta {
	m.ID, m.Title, m.Version = clip(m.ID, 300), clip(m.Title, 500), clip(m.Version, 100)
	m.Kind, m.MCF, m.Language = clip(m.Kind, 40), clip(m.MCF, 20), clip(m.Language, 40)
	m.Description, m.License, m.Level, m.Duration = clip(m.Description, 2000), clip(m.License, 200), clip(m.Level, 200), clip(m.Duration, 60)
	m.Authors, m.Subjects, m.Keywords = clipAll(m.Authors, 30, 200), clipAll(m.Subjects, 30, 100), clipAll(m.Keywords, 40, 100)
	m.Cover, m.File = clip(m.Cover, 1000), clip(m.File, 300)
	return m
}

// Version is one stored version of a course.
type Version struct {
	Blob    string `json:"blob"`
	Added   int64  `json:"added"` // unix ms
	Current bool   `json:"current"`
	Meta
	stamp crdt.Stamp
}

type item struct {
	versions map[string]*Version   // every version ever put, by blob
	named    map[string]crdt.Stamp // when a put or use last named the blob
	released map[string]crdt.Stamp // when it was last let go
	current  crdt.Register         // the chosen blob
	removed  crdt.Stamp
	origin   crdt.Register // of the latest put, as JSON
}

// has reports whether a version is still kept. It only compares stamps, so the order of arrival doesn't matter.
func (it *item) has(blob string) bool {
	n, ok := it.named[blob]
	return ok && it.versions[blob] != nil && it.removed.Less(n) && it.released[blob].Less(n)
}

func (it *item) kept() []*Version {
	var out []*Version
	for h, v := range it.versions {
		if it.has(h) {
			out = append(out, v)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[j].stamp.Less(out[i].stamp) })
	return out
}

func newest(m map[string]crdt.Stamp, k string, st crdt.Stamp) {
	if m[k].Less(st) {
		m[k] = st
	}
}

// Course is a library entry.
type Course struct {
	Key     string `json:"key"`
	Origin  string `json:"origin"` // import, share or studio
	From    string `json:"from,omitempty"`
	Added   int64  `json:"added"`
	Updated int64  `json:"updated"`
	Version
	// Previous is the version a rollback goes to, if there is one.
	Previous *Version `json:"previous,omitempty"`
}

type origin struct {
	Origin string `json:"origin"`
	From   string `json:"from,omitempty"`
}

func (s *Store) takeLibrary(b body, st crdt.Stamp) bool {
	if b.Key == "" || len(b.Key) > 400 {
		return false
	}
	named := b.Type == "put" || b.Type == "use"
	if named && !sol.ValidHash(b.Blob) || b.Type == "put" && b.Meta == nil || !named && b.Type != "remove" {
		return false
	}
	it := s.items[b.Key]
	if it == nil {
		it = &item{versions: map[string]*Version{}, named: map[string]crdt.Stamp{}, released: map[string]crdt.Stamp{}}
		s.items[b.Key] = it
	}
	for _, h := range b.Release {
		if h != b.Blob {
			newest(it.released, h, st)
		}
	}
	if b.Type == "remove" {
		if it.removed.Less(st) {
			it.removed = st
		}
		return true
	}
	newest(it.named, b.Blob, st)
	it.current.Set([]byte(b.Blob), st)
	if b.Type == "put" {
		if v := it.versions[b.Blob]; v == nil || v.stamp.Less(st) {
			it.versions[b.Blob] = &Version{Blob: b.Blob, Meta: b.Meta.Clip(), stamp: st, Added: st.Wall}
		}
		o, _ := json.Marshal(origin{b.Origin, b.From})
		it.origin.Set(o, st)
	}
	return true
}

func (it *item) view(key string) (Course, bool) {
	list := it.kept()
	if len(list) == 0 {
		return Course{}, false
	}
	cur := list[0]
	if h := string(it.current.Value()); it.has(h) {
		cur = it.versions[h]
	}
	c := Course{Key: key, Added: list[len(list)-1].Added, Updated: list[0].Added, Version: *cur}
	var o origin
	_ = json.Unmarshal(it.origin.Value(), &o)
	c.Origin, c.From, c.Current = o.Origin, o.From, true
	for _, v := range list {
		if v != cur {
			p := *v
			c.Previous = &p
			break
		}
	}
	return c, true
}

// Library lists the courses, by title.
func (s *Store) Library() []Course {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []Course{}
	for k, it := range s.items {
		if c, ok := it.view(k); ok {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := strings.ToLower(out[i].Title), strings.ToLower(out[j].Title)
		return a < b || a == b && out[i].Key < out[j].Key
	})
	return out
}

// Course returns one library entry.
func (s *Store) Course(key string) (Course, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if it := s.items[key]; it != nil {
		if c, ok := it.view(key); ok {
			return c, nil
		}
	}
	return Course{}, ErrNotFound
}

// Has reports whether any kept version, share or offer of mine still needs the blob.
func (s *Store) Has(blob string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, it := range s.items {
		if it.has(blob) {
			return true
		}
	}
	for _, m := range s.offers {
		for _, o := range m {
			if o.live() && o.Blob == blob {
				return true
			}
		}
	}
	return false
}

// Put adds a course or a new version of one. The version it replaces is kept for a rollback; older ones go.
func (s *Store) Put(ctx context.Context, key string, archive []byte, m Meta, origin, from string) (Course, error) {
	s.write.Lock()
	defer s.write.Unlock()
	m = m.Clip()
	info, err := s.api.PutBlob(ctx, bytes.NewReader(archive), m.File)
	if err != nil {
		return Course{}, err
	}
	for _, c := range s.Library() {
		if c.Key != key && (c.Blob == info.Hash || c.Previous != nil && c.Previous.Blob == info.Hash) {
			return Course{}, sol.Errorf("conflict", "this exact file is already in your library as “"+c.Title+"”")
		}
	}
	b := body{Type: "put", Key: key, Blob: info.Hash, Meta: &m, Origin: origin, From: from}
	if old, err := s.Course(key); err == nil {
		if old.Blob == info.Hash {
			return old, nil
		}
		s.mu.RLock()
		for _, v := range s.items[key].kept() {
			if v.Blob != old.Blob && v.Blob != info.Hash {
				b.Release = append(b.Release, v.Blob)
			}
		}
		s.mu.RUnlock()
	}
	if err := s.append(ctx, feedLibrary, b); err != nil {
		return Course{}, err
	}
	return s.Course(key)
}

// Rollback goes back to the version before this one. Doing it again returns to the newer one.
func (s *Store) Rollback(ctx context.Context, key string) (Course, error) {
	s.write.Lock()
	defer s.write.Unlock()
	c, err := s.Course(key)
	if err != nil {
		return c, err
	}
	if c.Previous == nil {
		return c, sol.Errorf("conflict", "there is no earlier version of this course to go back to")
	}
	if err := s.append(ctx, feedLibrary, body{Type: "use", Key: key, Blob: c.Previous.Blob}); err != nil {
		return c, err
	}
	return s.Course(key)
}

// Remove takes a course out of the library. The learner's records stay.
func (s *Store) Remove(ctx context.Context, key string) error {
	s.write.Lock()
	defer s.write.Unlock()
	if _, err := s.Course(key); err != nil {
		return err
	}
	s.mu.RLock()
	var all []string
	for _, v := range s.items[key].kept() {
		all = append(all, v.Blob)
	}
	s.mu.RUnlock()
	return s.append(ctx, feedLibrary, body{Type: "remove", Key: key, Release: all})
}
