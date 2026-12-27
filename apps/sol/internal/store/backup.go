package store

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"sort"
	"strings"
	"time"

	"github.com/apv022/sol/sdk/go/sol"
)

// A backup is a zip with records.json and, under files/, what was handed in with assignments. It holds the learner's
// records and no course packages. The format is documented in apps/sol/README.md.

const backupFormat = "theoria-learner-records/1"

type backupCourse struct {
	Key     string                  `json:"key"`
	ID      string                  `json:"id,omitempty"`
	Title   string                  `json:"title,omitempty"`
	Records map[string]backupRecord `json:"records"`
}

type backupRecord struct {
	Value json.RawMessage `json:"value"`
	Time  int64           `json:"time"` // unix ms
}

type backupFile struct {
	Format  string         `json:"format"`
	Made    string         `json:"made"`
	Courses []backupCourse `json:"courses"`
}

// Restored says what a restore did.
type Restored struct {
	Courses int `json:"courses"`
	Records int `json:"records"`
	Kept    int `json:"kept"` // records that were newer here
	Files   int `json:"files"`
}

// Backup writes the learner's records of one course, or of all with key "".
func (s *Store) Backup(ctx context.Context, w io.Writer, key string) error {
	f := backupFile{Format: backupFormat, Made: s.Now().UTC().Format(time.RFC3339), Courses: []backupCourse{}}
	keys := s.RecordKeys()
	if key != "" {
		keys = []string{key}
	}
	blobs := map[string]bool{}
	for _, k := range keys {
		c := backupCourse{Key: k, Records: map[string]backupRecord{}}
		vals := s.Values(k)
		var in Info
		_ = json.Unmarshal(vals[KeyInfo], &in)
		c.ID, c.Title = in.ID, in.Title
		s.mu.RLock()
		for n, v := range vals {
			c.Records[n] = backupRecord{v, s.records[k].cells[n].stamp.Wall}
			refs, _ := sol.BlobRefs(v)
			for _, h := range refs {
				blobs[h] = true
			}
		}
		s.mu.RUnlock()
		f.Courses = append(f.Courses, c)
	}
	z := zip.NewWriter(w)
	add := func(name string) (io.Writer, error) {
		return z.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: s.Now().UTC()})
	}
	out, err := add("records.json")
	if err != nil {
		return err
	}
	enc := json.NewEncoder(out)
	enc.SetIndent("", " ")
	if err := enc.Encode(f); err != nil {
		return err
	}
	var list []string
	for h := range blobs {
		list = append(list, h)
	}
	sort.Strings(list)
	for _, h := range list {
		rc, err := s.api.GetBlob(ctx, h, sol.BlobOptions{})
		if err != nil {
			return err
		}
		out, err := add("files/" + strings.TrimPrefix(h, "sha256:"))
		if err == nil {
			_, err = io.Copy(out, rc)
		}
		rc.Close()
		if err != nil {
			return err
		}
	}
	return z.Close()
}

// MaxBackup is the largest backup a restore takes.
const MaxBackup = 1 << 30

// Restore adds the records of a backup to what is here. A record that is newer here stays. Records that were here once
// and were reset since come back, because asking for the backup is newer than the reset.
func (s *Store) Restore(ctx context.Context, archive []byte, dry bool) (Restored, error) {
	var r Restored
	bad := sol.Errorf("bad_request", "this is not a Theoria backup")
	z, err := zip.NewReader(bytes.NewReader(archive), int64(len(archive)))
	if err != nil {
		return r, bad
	}
	var f backupFile
	files := map[string]*zip.File{}
	for _, e := range z.File {
		if e.Name == "records.json" {
			rc, err := e.Open()
			if err != nil {
				return r, bad
			}
			b, err := readAll(rc, 256<<20)
			rc.Close()
			if err != nil || json.Unmarshal(b, &f) != nil {
				return r, bad
			}
		} else if h, ok := strings.CutPrefix(e.Name, "files/"); ok && shaRe.MatchString(h) {
			files["sha256:"+h] = e
		}
	}
	if f.Format != backupFormat {
		if strings.HasPrefix(f.Format, "theoria-learner-records/") {
			return r, sol.Errorf("bad_request", "this backup was made by a newer version of Theoria")
		}
		return r, bad
	}
	s.write.Lock()
	defer s.write.Unlock()
	for _, c := range f.Courses {
		if c.Key == "" || len(c.Key) > 400 {
			return r, bad
		}
		set, have := Set{}, s.Values(c.Key)
		for k, v := range c.Records {
			if len(v.Value) == 0 || string(v.Value) == "null" || len(v.Value) > MaxValue {
				continue
			}
			if cur, ok := have[k]; ok {
				s.mu.RLock()
				newer := s.records[c.Key].cells[k].stamp.Wall >= v.Time
				s.mu.RUnlock()
				if newer {
					if !sameJSON(cur, v.Value) {
						r.Kept++
					}
					continue
				}
			}
			set[k] = v.Value
		}
		if len(set) == 0 {
			continue
		}
		r.Courses++
		r.Records += len(set)
		for _, v := range set {
			refs, _ := sol.BlobRefs(v.(json.RawMessage))
			for _, h := range refs {
				e := files[h]
				if e == nil {
					continue
				}
				delete(files, h)
				r.Files++
				if dry {
					continue
				}
				rc, err := e.Open()
				if err != nil {
					return r, bad
				}
				b, err := readAll(rc, 512<<20)
				rc.Close()
				if err != nil {
					return r, err
				}
				if "sha256:"+Sum(b) != h {
					return r, sol.Errorf("bad_request", "a file in this backup is damaged")
				}
				if _, err := s.api.PutBlob(ctx, bytes.NewReader(b), ""); err != nil {
					return r, err
				}
			}
		}
		if !dry {
			if err := s.writeLocked(ctx, c.Key, set); err != nil {
				return r, err
			}
		}
	}
	return r, nil
}

func sameJSON(a, b json.RawMessage) bool {
	var x, y bytes.Buffer
	return json.Compact(&x, a) == nil && json.Compact(&y, b) == nil && x.String() == y.String()
}
