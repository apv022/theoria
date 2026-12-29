package app

import (
	"cmp"
	"context"
	"encoding/json"
	"io"
	"path"
	"strings"
	"unicode/utf8"

	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/pack"
	"github.com/apv022/theoria/apps/sol/internal/store"
)

func (a *App) draftRows() []m {
	out := []m{}
	for _, d := range a.store.Drafts() {
		out = append(out, m{"id": d.ID, "title": d.Title, "kind": d.Kind, "valid": cmp.Or(d.Valid, "unchecked"), "updated": d.Updated, "updated_at": date(d.Updated), "copy": d.Copy, "path": "/studio/" + d.ID})
	}
	return out
}

// draftFiles reads a draft's files.
func (a *App) draftFiles(d *store.Draft) ([]pack.File, error) {
	out := make([]pack.File, 0, len(d.Files))
	for _, f := range d.Files {
		b, err := a.store.Kept(f.SHA256)
		if err != nil {
			return nil, err
		}
		out = append(out, pack.File{Path: f.Path, Data: b})
	}
	return out, nil
}

func (a *App) openDraft(ctx context.Context, id string) (*store.Draft, *pack.Package, []byte, error) {
	d, err := a.store.Draft(ctx, id)
	if err != nil {
		return nil, nil, nil, err
	}
	files, err := a.draftFiles(d)
	if err != nil {
		return nil, nil, nil, err
	}
	b, err := pack.Zip(files)
	if err != nil {
		return nil, nil, nil, err
	}
	p, err := pack.Open(ctx, b, fileName(d.Title))
	return d, p, b, err
}

func fileName(title string) string {
	var sb strings.Builder
	for _, r := range strings.ToLower(title) {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			sb.WriteRune(r)
		} else if sb.Len() > 0 && !strings.HasSuffix(sb.String(), "-") {
			sb.WriteByte('-')
		}
	}
	return cmp.Or(strings.Trim(sb.String(), "-"), "course") + ".mcf.zip"
}

func isText(p string) bool {
	switch strings.ToLower(path.Ext(p)) {
	case ".yaml", ".yml", ".mcf", ".md", ".markdown", ".txt", ".json", ".csv", ".vtt":
		return true
	}
	return false
}

func (a *App) keepFiles(files []pack.File) ([]store.File, error) {
	out := make([]store.File, 0, len(files))
	for _, f := range files {
		h, err := a.store.Keep(f.Data)
		if err != nil {
			return nil, err
		}
		kind := "binary"
		if isText(f.Path) {
			kind = "text"
		}
		out = append(out, store.File{Path: f.Path, SHA256: h, Size: int64(len(f.Data)), Kind: kind, MediaType: mediaType(f.Path)})
	}
	return out, nil
}

// starter is the smallest valid package of each kind.
func starter(kind, title string) []pack.File {
	t, _ := json.Marshal(title)
	id := strings.TrimSuffix(fileName(title), ".mcf.zip")
	lesson := "---\nid: first-lesson\ntitle: \"First lesson\"\n---\n\n:::mcf-activity\ntype: notes\nid: introduction\n:::\n\nStart writing here.\n\n:::mcf-end\n"
	head := "mcf: \"1.1\"\nkind: " + kind + "\nid: " + id + "\ntitle: " + string(t) + "\nlanguage: en\nversion: \"0.1.0\"\n"
	switch kind {
	case "lesson":
		return []pack.File{{Path: "manifest.yaml", Data: []byte(head + "entry: lesson.mcf\n")}, {Path: "lesson.mcf", Data: []byte(lesson)}}
	case "module":
		return []pack.File{{Path: "manifest.yaml", Data: []byte(head + "lessons:\n  - source: lessons/first-lesson.mcf\n")}, {Path: "lessons/first-lesson.mcf", Data: []byte(lesson)}}
	}
	return []pack.File{{Path: "manifest.yaml", Data: []byte(head + "chapters:\n  - source: chapters/one\n")},
		{Path: "chapters/one/chapter.yaml", Data: []byte("id: one\ntitle: First chapter\nlessons:\n  - lessons/first-lesson.mcf\n")},
		{Path: "chapters/one/lessons/first-lesson.mcf", Data: []byte(lesson)}}
}

func validity(p *pack.Package) string {
	if p.Valid {
		return "valid"
	}
	return "invalid"
}

func (a *App) actDraftCreate(ctx context.Context, x args, dry bool) (any, error) {
	var b []byte
	var err error
	name := ""
	switch {
	case x.Course != "" && x.Path != "":
		return nil, sol.Errorf("bad_request", "say either course or path")
	case x.Course != "":
		c, err := a.store.Course(x.Course)
		if err != nil {
			return nil, err
		}
		name = cmp.Or(c.File, fileName(c.Title))
		b, err = a.store.ReadBlob(ctx, c.Blob, "", pack.MaxArchive)
		if err != nil {
			return nil, err
		}
	case x.Path != "":
		if b, name, err = readPackage(x.Path); err != nil {
			return nil, err
		}
	case x.File != "": // sent by the page
		if b, err = a.store.Kept(x.File); err != nil {
			return nil, err
		}
		name = cmp.Or(x.Name, "course.mcf.zip")
	}
	d := store.Draft{ID: "d" + store.Sum([]byte(a.store.Now().String() + x.Title + name))[:15], Title: strings.TrimSpace(x.Title), Kind: cmp.Or(x.Kind, "course")}
	var files []pack.File
	if b != nil {
		p, err := pack.Open(ctx, b, name)
		if err != nil {
			return nil, err
		}
		// One with mistakes in it opens too: the studio is where they get fixed.
		if files, err = pack.Unzip(b); err != nil {
			return nil, sol.Errorf("bad_request", "this file can't be opened: "+err.Error())
		}
		d.Kind, d.Valid = cmp.Or(p.Meta.Kind, d.Kind), "valid"
		d.Title = cmp.Or(d.Title, p.Meta.Title, strings.TrimSuffix(strings.TrimSuffix(name, ".zip"), ".mcf"))
		if !p.Valid {
			d.Valid = "invalid"
		}
	} else {
		if d.Title == "" {
			return nil, sol.Errorf("bad_request", "give the draft a title, or a course or path to start from")
		}
		files = starter(d.Kind, d.Title)
		d.Valid = "valid"
	}
	out := m{"draft": d.ID, "title": d.Title, "kind": d.Kind, "files": len(files), "path": "/studio/" + d.ID}
	if dry {
		return out, nil
	}
	if d.Files, err = a.keepFiles(files); err != nil {
		return nil, err
	}
	if b != nil {
		if d.Original, err = a.store.Keep(b); err != nil {
			return nil, err
		}
	}
	_, err = a.store.SaveDraft(ctx, d, -1)
	return out, err
}

func (a *App) actDraftShow(ctx context.Context, x args, _ bool) (any, error) {
	d, err := a.store.Draft(ctx, x.Draft)
	if err != nil {
		return nil, err
	}
	if x.File != "" {
		for _, f := range d.Files {
			if f.Path == x.File {
				b, err := a.store.Kept(f.SHA256)
				if err != nil {
					return nil, err
				}
				if !utf8.Valid(b) {
					return m{"file": f.Path, "size": f.Size, "sha256": f.SHA256, "text": nil}, nil
				}
				return m{"file": f.Path, "size": f.Size, "text": string(b)}, nil
			}
		}
		return nil, sol.Errorf("not_found", "the draft has no file "+x.File)
	}
	files := []m{}
	for _, f := range d.Files {
		files = append(files, m{"path": f.Path, "size": f.Size})
	}
	return m{"draft": d.ID, "title": d.Title, "kind": d.Kind, "valid": cmp.Or(d.Valid, "unchecked"), "files": files}, nil
}

func (a *App) actDraftWrite(ctx context.Context, x args, dry bool) (any, error) {
	d, err := a.store.Draft(ctx, x.Draft)
	if err != nil {
		return nil, err
	}
	if clean := path.Clean(x.File); clean != x.File || strings.HasPrefix(clean, "../") || strings.HasPrefix(clean, "/") || clean == "." || clean == ".." || strings.Contains(clean, "\\") {
		return nil, sol.Errorf("bad_request", "bad path in the draft")
	}
	at := -1
	for i, f := range d.Files {
		if f.Path == x.File {
			at = i
		}
	}
	out := m{"draft": d.ID, "file": x.File}
	next := append([]store.File(nil), d.Files...)
	if x.Delete {
		if at < 0 {
			return nil, sol.Errorf("not_found", "the draft has no file "+x.File)
		}
		next = append(next[:at], next[at+1:]...)
		out["deleted"] = true
	} else {
		var b []byte
		switch {
		case x.Text != nil && x.From == "":
			b = []byte(*x.Text)
		case x.Text == nil && x.From != "":
			if err := fullPath(x.From); err != nil {
				return nil, err
			}
			if b, err = readFile(x.From, maxAsset); err != nil {
				return nil, err
			}
		default:
			return nil, sol.Errorf("bad_request", "give text, or from with the full path of a file")
		}
		out["size"] = len(b)
		if dry {
			return out, nil
		}
		kept, err := a.keepFiles([]pack.File{{Path: x.File, Data: b}})
		if err != nil {
			return nil, err
		}
		if at < 0 {
			next = append(next, kept[0])
		} else {
			next[at] = kept[0]
		}
	}
	if dry {
		return out, nil
	}
	rev := d.Revision
	d.Files, d.Valid, d.Doc = next, "unchecked", nil
	saved, err := a.store.SaveDraft(ctx, *d, rev)
	if err != nil {
		return nil, err
	}
	_, p, _, err := a.openDraft(ctx, d.ID)
	if err != nil {
		return nil, err
	}
	saved.Valid = validity(p)
	if p.Valid {
		saved.Title, saved.Kind = p.Meta.Title, p.Meta.Kind
	} else {
		out["problem"] = p.Summary()
	}
	out["valid"] = p.Valid
	_, err = a.store.SaveDraft(ctx, *saved, saved.Revision)
	return out, err
}

func (a *App) actDraftValidate(ctx context.Context, x args, _ bool) (any, error) {
	_, p, _, err := a.openDraft(ctx, x.Draft)
	if err != nil {
		return nil, err
	}
	return problems(p, m{"draft": x.Draft}), nil
}

func (a *App) actDraftExport(ctx context.Context, x args, dry bool) (any, error) {
	if err := canWrite(x.Path); err != nil {
		return nil, err
	}
	_, p, b, err := a.openDraft(ctx, x.Draft)
	if err != nil {
		return nil, err
	}
	if !p.Valid {
		return nil, sol.Errorf("bad_request", "the draft isn't valid yet: "+p.Summary())
	}
	out := m{"path": x.Path}
	if x.Older {
		o, err := pack.WriteOlder(ctx, b, "draft.mcf.zip")
		if err != nil {
			return nil, err
		}
		b = o.Archive
		out["lost"] = o.Report
	}
	out["size"], out["sha256"] = len(b), store.Sum(b)
	if dry {
		return out, nil
	}
	_, err = writeNew(x.Path, func(w io.Writer) error { _, err := w.Write(b); return err })
	return out, err
}

func (a *App) actDraftInstall(ctx context.Context, x args, dry bool) (any, error) {
	d, _, b, err := a.openDraft(ctx, x.Draft)
	if err != nil {
		return nil, err
	}
	out, err := a.install(ctx, b, fileName(d.Title), "studio", "", !x.Copy, x.Copy, dry)
	if err != nil || dry {
		return out, err
	}
	// The other devices get the course; let them have the draft it came from too.
	return out, a.store.Checkpoint(ctx, d.ID)
}

func (a *App) actDraftRemove(ctx context.Context, x args, dry bool) (any, error) {
	for _, d := range a.store.Drafts() {
		if d.ID == x.Draft {
			if dry {
				return m{"draft": d.ID, "title": d.Title}, nil
			}
			return m{"draft": d.ID, "title": d.Title}, a.store.DeleteDraft(ctx, d.ID)
		}
	}
	return nil, sol.Errorf("not_found", "no such draft")
}
