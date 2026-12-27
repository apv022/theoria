// Package pack is the only place that touches the MCF library: it opens packages, says what is wrong with them, and
// judges answers. Everything else works with the normalized JSON and with package learn.
package pack

import (
	"archive/zip"
	"bytes"
	"compress/flate"
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path"
	"sort"
	"strings"
	"time"

	mcf "github.com/apv022/mcf-go"
	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/learn"
	"github.com/apv022/theoria/apps/sol/internal/store"
)

// MaxArchive is the largest package file taken, a limit of this app and not of the format.
const MaxArchive = 512 << 20

// Problem is one finding about a package.
type Problem = mcf.Diagnostic

// Package is an opened package.
type Package struct {
	Valid    bool
	Problems []Problem
	JSON     []byte // the normalized package, when valid
	Meta     store.Meta
	// Course is set for what a learner can study. Otherwise Why says why not.
	Course *learn.Course
	Why    string
}

// File is a file of an unpacked package.
type File struct {
	Path string
	Data []byte
}

// Engine names the library version, so what was derived with an older one is derived again.
const Engine = mcf.Version

// Open reads a package file.
func Open(ctx context.Context, archive []byte, name string) (*Package, error) {
	return parse(ctx, mcf.OpenZip(bytes.NewReader(archive), int64(len(archive)), name), int64(len(archive)), name)
}

// OpenFiles reads an unpacked package.
func OpenFiles(ctx context.Context, files []File, name string) (*Package, error) {
	b, err := Zip(files)
	if err != nil {
		return nil, err
	}
	return Open(ctx, b, name)
}

func parse(ctx context.Context, src mcf.Source, size int64, name string) (*Package, error) {
	r, err := mcf.Parse(ctx, src, mcf.Options{})
	if err != nil {
		return nil, err
	}
	p := &Package{Valid: r.Valid, Problems: r.Diagnostics}
	if p.Problems == nil {
		p.Problems = []Problem{}
	}
	if !r.Valid || r.Package == nil {
		return p, nil
	}
	if p.JSON, err = json.Marshal(r.Package); err != nil {
		return nil, err
	}
	m := r.Package
	p.Meta = store.Meta{ID: m.ID, Title: m.Title, Kind: m.Kind, Version: m.Version, MCF: m.MCF, Language: m.Language, Cover: m.Cover,
		Description: m.Description, Authors: m.Authors, License: m.License, Subjects: m.Subjects, Keywords: m.Keywords, Level: level(m.Level), Duration: m.EstimatedDuration, Size: size, File: path.Base(strings.ReplaceAll(name, "\\", "/"))}
	if p.Course, err = learn.Decode(p.JSON); err != nil {
		p.Why = err.Error()
	} else {
		p.Meta.Lessons = len(p.Course.Lessons())
		p.Meta.Activities, p.Meta.Questions = p.Course.Counts()
	}
	return p, nil
}

func level(v any) string {
	switch v := v.(type) {
	case string:
		return v
	case map[string]any:
		for _, k := range []string{"label", "identifier"} {
			if s, ok := v[k].(string); ok && s != "" {
				return s
			}
		}
	}
	return ""
}

// Summary is one line about what is wrong.
func (p *Package) Summary() string {
	n := 0
	first := ""
	for _, d := range p.Problems {
		if d.Severity == mcf.SeverityError {
			if n++; first == "" {
				first = d.Message
				if d.File != "" {
					first = d.File + ": " + first
				}
			}
		}
	}
	switch n {
	case 0:
		return "nothing wrong"
	case 1:
		return first
	}
	return fmt.Sprintf("%s (and %d more problems)", first, n-1)
}

// ReadDir collects a course folder. Hidden files and folders are left out: they are the author's tools, not the course.
func ReadDir(dir string) ([]File, error) {
	var out []File
	var total int64
	root := os.DirFS(dir)
	err := fs.WalkDir(root, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if p != "." && strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if !d.Type().IsRegular() {
			return sol.Errorf("bad_request", p+" is not an ordinary file")
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if total += info.Size(); total > MaxArchive || len(out) > 20000 {
			return sol.Errorf("bad_request", "that folder is too large to be a course")
		}
		b, err := fs.ReadFile(root, p)
		if err == nil {
			out = append(out, File{p, b})
		}
		return err
	})
	return out, err
}

// Zip packs files the same way every time: sorted, no dates, manifest first.
func Zip(files []File) ([]byte, error) {
	files = append([]File(nil), files...)
	sort.Slice(files, func(i, j int) bool {
		a, b := files[i].Path, files[j].Path
		if (a == "manifest.yaml") != (b == "manifest.yaml") {
			return a == "manifest.yaml"
		}
		return a < b
	})
	var out bytes.Buffer
	z := zip.NewWriter(&out)
	for _, f := range files {
		h := &zip.FileHeader{Name: f.Path, Method: zip.Deflate, Modified: time.Date(1980, 1, 1, 0, 0, 0, 0, time.UTC)}
		if tooDense(f.Data) {
			h.Method = zip.Store
		}
		w, err := z.CreateHeader(h)
		if err != nil {
			return nil, err
		}
		if _, err := w.Write(f.Data); err != nil {
			return nil, err
		}
	}
	err := z.Close()
	return out.Bytes(), err
}

// tooDense reports whether a file would compress so well that readers take the archive for a zip bomb: the format's
// limit is 200 to 1.
func tooDense(b []byte) bool {
	if len(b) < 4096 {
		return false
	}
	var n counter
	w, _ := flate.NewWriter(&n, flate.DefaultCompression)
	_, _ = w.Write(b)
	_ = w.Close()
	return int(n)*150 < len(b)
}

type counter int

func (c *counter) Write(b []byte) (int, error) { *c += counter(len(b)); return len(b), nil }

// Unzip reads the files of a package that was already found valid.
func Unzip(archive []byte) ([]File, error) {
	z, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		return nil, err
	}
	var out []File
	for _, f := range z.File {
		if strings.HasSuffix(f.Name, "/") {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		var b bytes.Buffer
		_, err = b.ReadFrom(rc)
		rc.Close()
		if err != nil {
			return nil, err
		}
		out = append(out, File{f.Name, b.Bytes()})
	}
	return out, nil
}
