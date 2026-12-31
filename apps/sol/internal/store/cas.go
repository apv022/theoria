package store

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"github.com/apv022/sol/sdk/go/sol"
)

// The scratch folder holds file contents by hash on this device: the files of drafts being edited, and packages that
// were looked at but not taken yet. It is in the app's own folder and not in Sol, because it changes with every
// keystroke in the studio and a feed keeps everything forever. Drafts reach the other devices as checkpoints (drafts.go).

var shaRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Sum is the name of some content in the scratch folder.
func Sum(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func (s *Store) casPath(sum string) string { return filepath.Join(s.dir, "cas", sum) }

// Keep stores content in the scratch folder.
func (s *Store) Keep(b []byte) (string, error) {
	sum := Sum(b)
	p := s.casPath(sum)
	if _, err := os.Stat(p); err == nil {
		now := time.Now()
		return sum, os.Chtimes(p, now, now)
	}
	return sum, writeFile(p, b)
}

// Kept reads content back.
func (s *Store) Kept(sum string) ([]byte, error) {
	if !shaRe.MatchString(sum) {
		return nil, sol.Errorf("bad_request", "bad hash")
	}
	b, err := os.ReadFile(s.casPath(sum))
	if os.IsNotExist(err) {
		return nil, sol.Errorf("not_found", "that file is no longer here; send it again")
	}
	return b, err
}

// Missing lists the hashes the scratch folder doesn't have.
func (s *Store) Missing(sums []string) []string {
	out := []string{}
	for _, h := range sums {
		if !shaRe.MatchString(h) {
			continue
		}
		if _, err := os.Stat(s.casPath(h)); err != nil {
			out = append(out, h)
		}
	}
	return out
}

// cleanScratch removes what no draft uses and nobody touched for a day.
func (s *Store) cleanScratch(used map[string]bool) {
	names, err := os.ReadDir(filepath.Join(s.dir, "cas"))
	if err != nil {
		return
	}
	for _, n := range names {
		info, err := n.Info()
		if err == nil && !used[n.Name()] && time.Since(info.ModTime()) > 24*time.Hour {
			_ = os.Remove(filepath.Join(s.dir, "cas", n.Name()))
		}
	}
}

// writeFile replaces a file in one step, so a crash leaves the old or the new one.
func writeFile(path string, b []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

// readAll reads at most limit bytes.
func readAll(r io.Reader, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err == nil && int64(len(b)) > limit {
		err = sol.Errorf("bad_request", "too large")
	}
	return b, err
}
