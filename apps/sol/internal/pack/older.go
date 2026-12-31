package pack

import (
	"bytes"
	"context"
	"sort"

	mcf "github.com/apv022/mcf-go"
	"github.com/apv022/sol/sdk/go/sol"
)

// Loss names one thing that MCF 1.1 can't hold as it was.
type Loss = mcf.Loss

// Older is a package of the 1.2 candidate written as MCF 1.1.
type Older struct {
	Archive []byte
	Changed map[string][]byte // files that differ from the package's own, or are new
	Report  []Loss
}

// WriteOlder writes a package of the 1.2 candidate as MCF 1.1. Figures without a picture of their own get a drawing.
func WriteOlder(ctx context.Context, archive []byte, name string) (*Older, error) {
	src := mcf.OpenZip(bytes.NewReader(archive), int64(len(archive)), name)
	r, err := mcf.Parse(ctx, src, mcf.Options{})
	if err != nil {
		return nil, err
	}
	if !r.Valid || r.Package == nil {
		return nil, sol.Errorf("bad_request", "only a package without mistakes can be written as MCF 1.1")
	}
	if r.Package.MCF != mcf.Candidate {
		return nil, sol.Errorf("bad_request", "this is MCF "+r.Package.MCF+" already")
	}
	fsys, err := src.FS(ctx, mcf.Limits{})
	if err != nil {
		return nil, err
	}
	d, err := mcf.Downlevel(ctx, r.Package, fsys, mcf.DownlevelOptions{Draw: true})
	if err != nil {
		return nil, err
	}
	files, err := Unzip(archive)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for i := range files {
		if b, ok := d.Files[files[i].Path]; ok {
			files[i].Data = b
		}
		seen[files[i].Path] = true
	}
	var added []string
	for p := range d.Files {
		if !seen[p] {
			added = append(added, p)
		}
	}
	sort.Strings(added)
	for _, p := range added {
		files = append(files, File{p, d.Files[p]})
	}
	out := &Older{Changed: d.Files, Report: d.Report}
	out.Archive, err = Zip(files)
	return out, err
}
