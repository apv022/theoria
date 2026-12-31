package app

import (
	"archive/zip"
	"bufio"
	"bytes"
	"compress/flate"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/learn"
	"github.com/apv022/theoria/apps/sol/internal/pack"
	"github.com/apv022/theoria/apps/sol/internal/store"
)

// loaded is an opened course.
type loaded struct {
	hash   string
	course *learn.Course
	gz     []byte // the normalized JSON, compressed, as the page gets it

	once sync.Once
	text []passage
}

func (l *loaded) passages() []passage {
	l.once.Do(func() { l.text = passagesOf(l.course) })
	return l.text
}

// courses keeps opened packages. Parsing a large course takes a while on a small computer, so the normalized JSON is
// also kept in the app's folder. It can be deleted at any time.
type courses struct {
	mu   sync.Mutex
	open map[string]*slot
	dir  string
}

type slot struct {
	mu   sync.Mutex
	got  *loaded
	used time.Time
}

const keepOpen = 24

// open returns the course in a blob.
func (a *App) open(ctx context.Context, hash string) (*loaded, error) {
	a.courses.mu.Lock()
	s := a.courses.open[hash]
	if s == nil {
		s = &slot{}
		a.courses.open[hash] = s
		a.evict()
	}
	s.used = time.Now()
	a.courses.mu.Unlock()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.got != nil {
		return s.got, nil
	}
	gz, course := a.cached(hash)
	if course == nil {
		b, err := a.store.ReadBlob(ctx, hash, "", pack.MaxArchive)
		if err != nil {
			if errors.Is(err, sol.ErrNotFound) || errors.Is(err, sol.ErrUnavailable) {
				return nil, sol.Errorf("unavailable", "the file of this course isn't on this device and none of your other devices has it right now")
			}
			return nil, err
		}
		p, err := pack.Open(ctx, b, "course.mcf.zip")
		if err != nil {
			return nil, err
		}
		if p.Course == nil {
			return nil, sol.Errorf("bad_request", "this course can't be opened any more: "+p.Summary())
		}
		gz, course = squeeze(p.JSON), p.Course
		a.cache(hash, gz)
	}
	s.got = &loaded{hash: hash, course: course, gz: gz}
	return s.got, nil
}

// evict drops the courses nobody opened for longest. Call with the lock held.
func (a *App) evict() {
	for len(a.courses.open) > keepOpen {
		var old string
		for h, s := range a.courses.open {
			if old == "" || s.used.Before(a.courses.open[old].used) {
				old = h
			}
		}
		delete(a.courses.open, old)
	}
}

func squeeze(b []byte) []byte {
	var out bytes.Buffer
	z := gzip.NewWriter(&out)
	_, _ = z.Write(b)
	_ = z.Close()
	return out.Bytes()
}

func (a *App) cachePath(hash string) string {
	return filepath.Join(a.courses.dir, strings.TrimPrefix(hash, "sha256:")+"."+pack.Engine+".json.gz")
}

func (a *App) cached(hash string) ([]byte, *learn.Course) {
	gz, err := os.ReadFile(a.cachePath(hash))
	if err != nil {
		return nil, nil
	}
	z, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		return nil, nil
	}
	b, err := io.ReadAll(z)
	if err != nil {
		return nil, nil
	}
	c, err := learn.Decode(b)
	if err != nil {
		return nil, nil
	}
	return gz, c
}

func (a *App) cache(hash string, gz []byte) {
	tmp := a.cachePath(hash) + ".tmp"
	if os.WriteFile(tmp, gz, 0o600) == nil {
		_ = os.Rename(tmp, a.cachePath(hash))
	}
}

// sweep deletes cached courses that are no longer in the library, or were made by another version of the library.
func (a *App) sweep() {
	keep := map[string]bool{}
	for _, c := range a.store.Library() {
		keep[a.cachePath(c.Blob)] = true
		if c.Previous != nil {
			keep[a.cachePath(c.Previous.Blob)] = true
		}
	}
	names, _ := filepath.Glob(filepath.Join(a.courses.dir, "*"))
	for _, n := range names {
		if !keep[n] {
			_ = os.Remove(n)
		}
	}
}

// view is a course with everything that is known about studying it.
type view struct {
	store.Course
	*loaded
	records *learn.Records
	vals    map[string]json.RawMessage
	state   *learn.State
}

func (a *App) view(ctx context.Context, key string) (*view, error) {
	c, err := a.store.Course(key)
	if err != nil {
		return nil, err
	}
	l, err := a.open(ctx, c.Blob)
	if err != nil {
		return nil, err
	}
	v := &view{Course: c, loaded: l, vals: a.store.Values(key)}
	v.records = store.Decode(v.vals)
	v.state = learn.Derive(key, l.course, v.records, pack.Evaluate)
	return v, nil
}

func (v *view) lesson(id string) (*learn.Lesson, error) {
	if l := v.course.Lesson(id); l != nil {
		return l, nil
	}
	return nil, sol.Errorf("not_found", "“"+v.Title+"” has no lesson “"+id+"”")
}

func (v *view) activity(lesson, id string) (*learn.Lesson, *learn.Activity, error) {
	l, err := v.lesson(lesson)
	if err != nil {
		return nil, nil, err
	}
	if a := l.Activity(id); a != nil {
		return l, a, nil
	}
	return nil, nil, sol.Errorf("not_found", "lesson “"+lesson+"” has no activity “"+id+"”")
}

// index lists the files in a stored package.
type index struct {
	size  int64
	files map[string]*zip.File
}

func (a *App) contents(blob string) (*index, error) {
	a.assets.mu.Lock()
	defer a.assets.mu.Unlock()
	if x := a.assets.index[blob]; x != nil {
		return x, nil
	}
	b, err := a.store.Blob(a.ctx, blob, "")
	if err != nil {
		return nil, err
	}
	z, err := zip.NewReader(b, b.Size())
	if err != nil {
		return nil, err
	}
	x := &index{size: b.Size(), files: map[string]*zip.File{}}
	for _, f := range z.File {
		x.files[f.Name] = f
	}
	if len(a.assets.index) >= keepOpen {
		clear(a.assets.index)
	}
	a.assets.index[blob] = x
	return x, nil
}

// assets remembers where files are in stored packages, and the last large file, because a player asks for a video in
// many small pieces.
type assets struct {
	mu    sync.Mutex
	index map[string]*index
	last  string
	data  []byte
}

const maxAsset = 64 << 20 // the format's limit for one file

// asset reads one file of a package.
func (a *App) asset(ctx context.Context, blob, name string) ([]byte, error) {
	a.assets.mu.Lock()
	if a.assets.last == blob+"/"+name {
		defer a.assets.mu.Unlock()
		return a.assets.data, nil
	}
	a.assets.mu.Unlock()
	x, err := a.contents(blob)
	if err != nil {
		return nil, err
	}
	f := x.files[name]
	if f == nil || strings.HasSuffix(name, "/") {
		return nil, sol.Errorf("not_found", "no such file in this course")
	}
	// Read the entry in one go. archive/zip would ask Sol for it 4 KB at a time.
	off, err := f.DataOffset()
	if err != nil {
		return nil, err
	}
	b, err := a.store.Blob(ctx, blob, "")
	if err != nil {
		return nil, err
	}
	defer b.Close()
	if _, err := b.Seek(off, io.SeekStart); err != nil {
		return nil, err
	}
	var r io.Reader = io.LimitReader(b, int64(f.CompressedSize64))
	if f.Method == zip.Deflate {
		r = flate.NewReader(bufio.NewReader(r))
	}
	data, err := io.ReadAll(io.LimitReader(r, maxAsset+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxAsset {
		return nil, sol.Errorf("bad_request", "that file is too large")
	}
	if len(data) > 1<<20 {
		a.assets.mu.Lock()
		a.assets.last, a.assets.data = blob+"/"+name, data
		a.assets.mu.Unlock()
	}
	return data, nil
}
