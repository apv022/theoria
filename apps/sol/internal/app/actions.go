package app

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/learn"
	"github.com/apv022/theoria/apps/sol/internal/pack"
	"github.com/apv022/theoria/apps/sol/internal/store"
)

type m = map[string]any

// args is every argument an action can have. The manifest's schema says which ones each action takes.
type args struct {
	Course, Lesson, Activity, Question string
	Query                              string
	Limit                              int
	Path, Blob, File, Name             string
	Update, Copy, Previous, Records    bool
	Response                           json.RawMessage
	Keep, Undo                         bool
	Text                               *string
	URL                                string
	Files                              []string
	Label, ID, Quote, Note             string
	Open                               bool
	Levels                             map[string]string
	Points                             *float64
	Title, Kind, Draft, From           string
	Delete, Older                      bool
	People                             []string
}

func (a *App) handleActions() {
	on := func(name string, f func(ctx context.Context, x args, dry bool) (any, error)) {
		name = "theoria." + name
		h := func(ctx context.Context, c sol.Call) (any, error) {
			var x args
			if err := json.Unmarshal(c.Args, &x); err != nil {
				return nil, sol.Errorf("bad_request", err.Error())
			}
			// Reading a path the caller names would let another app look at files through this one.
			if c.Caller.App != "" && a.specs[name].Effect == sol.EffectRead && x.Path != "" {
				return nil, sol.Errorf("forbidden", "another app can't name a path; pass a blob")
			}
			v, err := f(ctx, x, c.DryRun)
			return v, plainError(err)
		}
		a.calls[name] = h
		a.actions.Handle(name, h)
	}
	on("library", a.actLibrary)
	on("show", a.actShow)
	on("search", func(ctx context.Context, x args, _ bool) (any, error) {
		return a.Search(ctx, x.Query, x.Course, x.Limit)
	})
	on("validate", a.actValidate)
	on("import", a.actImport)
	on("export", a.actExport)
	on("rollback", a.actRollback)
	on("remove", a.actRemove)
	on("progress", a.actProgress)
	on("answer", a.actAnswer)
	on("submit", a.actSubmit)
	on("complete", a.actComplete)
	on("restart", a.actRestart)
	on("bookmark.list", a.actBookmarks)
	on("bookmark.add", a.actBookmark)
	on("bookmark.remove", a.actUnbookmark)
	on("note.list", a.actNotes)
	on("note.save", a.actNote)
	on("note.remove", a.actNoteRemove)
	on("review.list", a.actReviews)
	on("review.save", a.actReview)
	on("review.clear", a.actReviewClear)
	on("draft.list", func(context.Context, args, bool) (any, error) { return a.draftRows(), nil })
	on("draft.create", a.actDraftCreate)
	on("draft.show", a.actDraftShow)
	on("draft.write", a.actDraftWrite)
	on("draft.validate", a.actDraftValidate)
	on("draft.export", a.actDraftExport)
	on("draft.install", a.actDraftInstall)
	on("draft.remove", a.actDraftRemove)
	on("share", a.actShare)
	on("unshare", a.actUnshare)
	on("shares", a.actShares)
	on("take", a.actTake)
	on("backup", a.actBackup)
	on("restore", a.actRestore)
}

// plainError gives errors from the computer a code and drops nothing.
func plainError(err error) error {
	var e *sol.Error
	switch {
	case err == nil || errors.As(err, &e):
		return err
	case errors.Is(err, os.ErrNotExist):
		return sol.Errorf("not_found", err.Error())
	case errors.Is(err, os.ErrPermission):
		return sol.Errorf("forbidden", err.Error())
	case errors.Is(err, os.ErrExist):
		return sol.Errorf("conflict", err.Error())
	}
	return err
}

func date(ms int64) string {
	if ms == 0 {
		return ""
	}
	return time.UnixMilli(ms).UTC().Format(time.RFC3339)
}

// Row is a course in the library list.
type Row struct {
	store.Course
	Percent     int    `json:"percent"`
	LessonsDone int    `json:"lessons_done"`
	StudiedAt   string `json:"studied_at,omitempty"`
	Studied     int64  `json:"studied,omitempty"`
	Started     bool   `json:"started"`
	// Lesson is where the learner was.
	Lesson      string `json:"lesson,omitempty"`
	LessonTitle string `json:"lesson_title,omitempty"`
	Path        string `json:"path"`
	Bookmarks   int    `json:"bookmarks,omitempty"`
	ToReview    int    `json:"to_review,omitempty"`
	Problem     string `json:"problem,omitempty"`
	Shared      int    `json:"shared,omitempty"`
}

func (a *App) rows(ctx context.Context, query string) []Row {
	out := []Row{}
	q := fold([]rune(strings.TrimSpace(query)))
	for _, c := range a.store.Library() {
		if len(q) > 0 && find(fold([]rune(strings.Join(append(append([]string{c.Title, c.Key}, c.Subjects...), c.Authors...), " "))), q) < 0 {
			continue
		}
		out = append(out, a.row(ctx, c))
	}
	return out
}

func (a *App) row(ctx context.Context, c store.Course) Row {
	r := Row{Course: c, Path: readPath(c.Key, "", "")}
	first, last := a.store.Studied(c.Key)
	r.Started, r.Studied, r.StudiedAt = first > 0, last, date(last)
	v, err := a.view(ctx, c.Key)
	if err != nil {
		r.Problem = message(err)
		return r
	}
	r.Percent, r.LessonsDone = v.state.Percent(), v.state.LessonsDone
	if l := v.course.Lesson(v.place().Lesson); l != nil {
		r.Lesson, r.LessonTitle = l.ID, l.Title
		r.Path = readPath(c.Key, l.ID, "")
	}
	for k := range v.vals {
		if strings.HasPrefix(k, store.KeyBookmark) {
			r.Bookmarks++
		}
	}
	for _, x := range v.reviews() {
		if !x.Done {
			r.ToReview++
		}
	}
	return r
}

func (v *view) place() (p store.Place) {
	_ = json.Unmarshal(v.vals[store.KeyPlace], &p)
	return
}

func message(err error) string {
	var e *sol.Error
	if errors.As(err, &e) && e.Message != "" {
		return e.Message
	}
	return err.Error()
}

// newTypes adds what someone needs to know to answer a question of MCF 1.2 without seeing it.
func newTypes(q *learn.Question, row m) {
	raw := map[string]json.RawMessage{"columns": q.Columns, "variables": q.Variables, "tests": q.Tests}
	for name, v := range raw {
		if len(v) > 0 {
			row[name] = v
		}
	}
	for name, v := range map[string]string{"figure": q.Figure, "language": q.Language, "starter": q.Starter} {
		if v != "" {
			row[name] = v
		}
	}
	if q.MinRows > 0 {
		row["minimum_rows"] = q.MinRows
	}
	var answer [][]any
	if q.Type == "matrix" && json.Unmarshal(q.Answer, &answer) == nil && len(answer) > 0 {
		row["rows"], row["per_row"] = len(answer), len(answer[0])
	}
}

func (a *App) actLibrary(ctx context.Context, x args, _ bool) (any, error) {
	return a.rows(ctx, x.Query), nil
}

func (a *App) actShow(ctx context.Context, x args, _ bool) (any, error) {
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, err
	}
	if x.Lesson != "" {
		l, err := v.lesson(x.Lesson)
		if err != nil {
			return nil, err
		}
		var acts []m
		for _, ac := range l.Activities {
			row := m{"id": ac.ID, "type": ac.Type, "title": ac.Title, "content": ac.Content, "done": v.state.Activities[learn.Key(l.ID, ac.ID)]}
			var qs []m
			for _, q := range learn.Order(x.Course, l, ac) {
				qr := m{"id": q.ID, "type": q.Type, "prompt": q.Prompt, "points": q.Points, "required": q.Required}
				for name, set := range map[string][]learn.Item{"options": q.Options, "premises": q.Premises, "responses": q.Responses, "items": q.Items} {
					if len(set) > 0 {
						rows := []m{}
						for _, it := range set {
							rows = append(rows, m{"id": it.ID, "text": it.Text})
						}
						qr[name] = rows
					}
				}
				if q.Unit != "" {
					qr["unit"] = q.Unit
				}
				newTypes(q, qr)
				if s, ok := v.state.Questions[learn.Key(l.ID, ac.ID, q.ID)]; ok {
					qr["answer"] = s
				}
				qs = append(qs, qr)
			}
			if qs != nil {
				row["questions"] = qs
			}
			var figures []*learn.Figure
			var examples []*learn.Steps
			for _, b := range ac.Blocks {
				if f, s := b.Read(); f != nil {
					figures = append(figures, f)
				} else if s != nil {
					examples = append(examples, s)
				}
			}
			if figures != nil {
				row["figures"] = figures
			}
			if examples != nil {
				row["worked_examples"] = examples
			}
			if ac.Submission != nil {
				row["submission"] = ac.Submission
			}
			acts = append(acts, row)
		}
		return m{"course": x.Course, "lesson": l.ID, "title": l.Title, "description": l.Description, "done": v.state.Lessons[l.ID], "path": readPath(x.Course, l.ID, ""), "activities": acts}, nil
	}
	rows := []m{}
	for _, ch := range v.course.Chapters {
		for _, l := range ch.Lessons {
			rows = append(rows, m{"chapter": ch.Title, "lesson": l.ID, "title": l.Title, "done": v.state.Lessons[l.ID], "path": readPath(x.Course, l.ID, "")})
		}
	}
	return m{"course": v.Course, "path": readPath(x.Course, "", ""), "percent": v.state.Percent(), "lessons": rows}, nil
}

// archive gets the bytes of a package an action names, and the name of its file.
func (a *App) archive(ctx context.Context, x args) ([]byte, string, error) {
	n := 0
	for _, s := range []string{x.Path, x.Blob, x.File} {
		if s != "" {
			n++
		}
	}
	if n != 1 {
		return nil, "", sol.Errorf("bad_request", "say which file: path (a full path) or blob")
	}
	switch {
	case x.Path != "":
		return readPackage(x.Path)
	case x.Blob != "":
		if !sol.ValidHash(x.Blob) {
			return nil, "", sol.Errorf("bad_request", "a blob looks like sha256: and 64 hex digits")
		}
		b, err := a.store.ReadBlob(ctx, x.Blob, "", pack.MaxArchive)
		return b, cmp.Or(x.Name, "course.mcf.zip"), err
	}
	b, err := a.store.Kept(x.File)
	return b, cmp.Or(x.Name, "course.mcf.zip"), err
}

func fullPath(p string) error {
	if !filepath.IsAbs(p) {
		return sol.Errorf("bad_request", "give the full path, starting with /: this app runs in its own folder and can't tell where you are")
	}
	return nil
}

func readPackage(p string) ([]byte, string, error) {
	if err := fullPath(p); err != nil {
		return nil, "", err
	}
	info, err := os.Stat(p)
	if err != nil {
		return nil, "", err
	}
	if info.IsDir() {
		files, err := pack.ReadDir(p)
		if err != nil {
			return nil, "", err
		}
		b, err := pack.Zip(files)
		return b, filepath.Base(p) + ".mcf.zip", err
	}
	b, err := readFile(p, pack.MaxArchive)
	return b, filepath.Base(p), err
}

func readFile(p string, limit int64) ([]byte, error) {
	f, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, sol.Errorf("bad_request", p+" is not an ordinary file")
	}
	if info.Size() > limit {
		return nil, sol.Errorf("bad_request", fmt.Sprintf("%s is larger than %d MB", filepath.Base(p), limit>>20))
	}
	return io.ReadAll(io.LimitReader(f, limit))
}

// writeNew creates a file and never replaces one.
func writeNew(p string, write func(io.Writer) error) (int64, error) {
	if err := fullPath(p); err != nil {
		return 0, err
	}
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return 0, err
	}
	err = write(f)
	info, serr := f.Stat()
	if err = errors.Join(err, serr, f.Close()); err != nil {
		_ = os.Remove(p)
		return 0, err
	}
	return info.Size(), nil
}

func canWrite(p string) error {
	if err := fullPath(p); err != nil {
		return err
	}
	if _, err := os.Lstat(p); err == nil {
		return sol.Errorf("conflict", p+" is there already")
	}
	if info, err := os.Stat(filepath.Dir(p)); err != nil || !info.IsDir() {
		return sol.Errorf("not_found", "there is no folder "+filepath.Dir(p))
	}
	return nil
}

func problems(p *pack.Package, extra m) m {
	out := m{"valid": p.Valid, "diagnostics": p.Problems}
	if p.Valid {
		out["id"], out["title"], out["version"], out["kind"], out["mcf"] = p.Meta.ID, p.Meta.Title, p.Meta.Version, p.Meta.Kind, p.Meta.MCF
		out["lessons"], out["questions"] = p.Meta.Lessons, p.Meta.Questions
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func (a *App) actValidate(ctx context.Context, x args, _ bool) (any, error) {
	b, name, err := a.archive(ctx, x)
	if err != nil {
		return nil, err
	}
	p, err := pack.Open(ctx, b, name)
	if err != nil {
		return nil, err
	}
	return problems(p, nil), nil
}

// Plan is what an import would do.
type Plan struct {
	Valid       bool           `json:"valid"`
	Diagnostics []pack.Problem `json:"diagnostics"`
	Readable    bool           `json:"readable"`
	Why         string         `json:"why,omitempty"`
	Course      *store.Meta    `json:"course,omitempty"`
	// Does is "add", "update", "same" (that file is the current version) or "back" (it is the version before).
	Does string        `json:"does,omitempty"`
	Key  string        `json:"key,omitempty"`
	Have *store.Course `json:"have,omitempty"`
	// Kept and Lost count saved answers that do and don't fit the new version.
	Kept int `json:"kept,omitempty"`
	Lost int `json:"lost,omitempty"`
}

func (a *App) plan(ctx context.Context, archive []byte, name string) (*Plan, *pack.Package, error) {
	p, err := pack.Open(ctx, archive, name)
	if err != nil {
		return nil, nil, err
	}
	r := &Plan{Valid: p.Valid, Diagnostics: p.Problems, Readable: p.Course != nil, Why: p.Why}
	if !p.Valid || p.Course == nil {
		return r, p, nil
	}
	r.Course, r.Key, r.Does = &p.Meta, p.Meta.ID, "add"
	have, err := a.store.Course(r.Key)
	if err == nil {
		r.Have, r.Does = &have, "update"
		switch sum := "sha256:" + store.Sum(archive); {
		case have.Blob == sum:
			r.Does = "same"
		case have.Previous != nil && have.Previous.Blob == sum:
			r.Does = "back"
		}
	}
	for k, ans := range store.Decode(a.store.Values(r.Key)).Answers {
		if q := findQuestion(p.Course, k); q != nil && q.Usable(ans.Response, pack.Evaluate) {
			r.Kept++
		} else {
			r.Lost++
		}
	}
	return r, p, nil
}

func findQuestion(c *learn.Course, key string) *learn.Question {
	ids := strings.Split(key, ":")
	if len(ids) != 3 || c.Lesson(ids[0]) == nil {
		return nil
	}
	if ac := c.Lesson(ids[0]).Activity(ids[1]); ac != nil {
		return ac.Question(ids[2])
	}
	return nil
}

func (a *App) install(ctx context.Context, archive []byte, name, origin, from string, update, copy, dry bool) (any, error) {
	r, p, err := a.plan(ctx, archive, name)
	if err != nil {
		return nil, err
	}
	switch {
	case !r.Valid:
		return nil, sol.Errorf("bad_request", "this is not a valid course: "+p.Summary())
	case !r.Readable:
		return nil, sol.Errorf("bad_request", r.Why)
	case r.Does == "same" && !copy:
		return m{"key": r.Key, "did": "nothing", "title": r.Course.Title, "version": r.Course.Version, "message": "this exact file is already the current version"}, nil
	case r.Have != nil && copy:
		key := r.Key
		for i := 2; ; i++ {
			if _, err := a.store.Course(key); errors.Is(err, sol.ErrNotFound) {
				break
			}
			key = fmt.Sprintf("%s~%d", r.Key, i)
		}
		r.Key, r.Does = key, "add"
	case r.Have != nil && !update:
		return nil, sol.Errorf("conflict", fmt.Sprintf("“%s” is already in your library as version %s. Say update to replace it with version %s (your progress stays and you can go back), or copy to keep both", r.Have.Title, orNone(r.Have.Version.Version), orNone(r.Course.Version)))
	}
	out := m{"key": r.Key, "did": r.Does, "title": r.Course.Title, "version": r.Course.Version, "lessons": r.Course.Lessons, "questions": r.Course.Questions, "path": readPath(r.Key, "", "")}
	if r.Have != nil && r.Does != "add" {
		out["before"], out["answers_kept"], out["answers_that_no_longer_fit"] = r.Have.Version.Version, r.Kept, r.Lost
	}
	if dry {
		return out, nil
	}
	c, err := a.store.Put(ctx, r.Key, archive, p.Meta, origin, from)
	if err != nil {
		return nil, err
	}
	a.cache(c.Blob, squeeze(p.JSON))
	return out, nil
}

func orNone(v string) string { return cmp.Or(v, "(none)") }

func (a *App) actImport(ctx context.Context, x args, dry bool) (any, error) {
	b, name, err := a.archive(ctx, x)
	if err != nil {
		return nil, err
	}
	return a.install(ctx, b, cmp.Or(x.Name, name), "import", "", x.Update, x.Copy, dry)
}

func (a *App) actExport(ctx context.Context, x args, dry bool) (any, error) {
	c, err := a.store.Course(x.Course)
	if err != nil {
		return nil, err
	}
	v := c.Version
	if x.Previous {
		if c.Previous == nil {
			return nil, sol.Errorf("not_found", "there is no earlier version")
		}
		v = *c.Previous
	}
	if err := canWrite(x.Path); err != nil {
		return nil, err
	}
	out := m{"path": x.Path, "size": v.Size, "sha256": strings.TrimPrefix(v.Blob, "sha256:"), "version": v.Meta.Version}
	if dry {
		return out, nil
	}
	b, err := a.store.Blob(ctx, v.Blob, "")
	if err != nil {
		return nil, err
	}
	defer b.Close()
	_, err = writeNew(x.Path, func(w io.Writer) error { _, err := io.Copy(w, b); return err })
	return out, err
}

func (a *App) actRollback(ctx context.Context, x args, dry bool) (any, error) {
	c, err := a.store.Course(x.Course)
	if err != nil {
		return nil, err
	}
	if c.Previous == nil {
		return nil, sol.Errorf("conflict", "there is no earlier version of this course to go back to")
	}
	out := m{"key": x.Course, "from": c.Version.Version, "to": c.Previous.Version}
	if !dry {
		_, err = a.store.Rollback(ctx, x.Course)
	}
	return out, err
}

func (a *App) actRemove(ctx context.Context, x args, dry bool) (any, error) {
	c, err := a.store.Course(x.Course)
	inLibrary := err == nil
	n := len(a.store.Values(x.Course))
	if !inLibrary && !(x.Records && n > 0) {
		return nil, err
	}
	out := m{"key": x.Course, "title": c.Title, "removed": inLibrary, "records": n, "records_deleted": x.Records}
	if dry {
		return out, nil
	}
	if inLibrary {
		if _, err := a.store.Unshare(ctx, x.Course, nil); err != nil {
			return nil, err
		}
		if err := a.store.Remove(ctx, x.Course); err != nil {
			return nil, err
		}
		a.sweep()
	}
	if x.Records {
		return out, a.store.Reset(ctx, x.Course, true)
	}
	return out, nil
}

func (a *App) actProgress(ctx context.Context, x args, _ bool) (any, error) {
	if x.Course == "" {
		out := []m{}
		for _, r := range a.rows(ctx, "") {
			out = append(out, m{"course": r.Key, "title": r.Title, "percent": r.Percent, "lessons_done": r.LessonsDone, "lessons": r.Lessons, "studied_at": r.StudiedAt, "to_review": r.ToReview})
		}
		return out, nil
	}
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, err
	}
	lessons := []m{}
	for _, l := range v.course.Lessons() {
		row := m{"lesson": l.ID, "title": l.Title, "done": v.state.Lessons[l.ID]}
		right, wrong := 0, 0
		var scores []m
		for _, ac := range l.Activities {
			if s, ok := v.state.Assessments[learn.Key(l.ID, ac.ID)]; ok {
				scores = append(scores, m{"activity": ac.ID, "title": ac.Title, "score": s.Score, "passed": s.Passed, "waits_for_review": s.PendingManual, "attempts": s.Attempts})
			}
			for _, q := range ac.Questions {
				if s := v.state.Questions[learn.Key(l.ID, ac.ID, q.ID)]; s.Correct != nil {
					if *s.Correct {
						right++
					} else {
						wrong++
					}
				}
			}
		}
		row["right"], row["wrong"] = right, wrong
		if scores != nil {
			row["assessments"] = scores
		}
		lessons = append(lessons, row)
	}
	_, last := a.store.Studied(x.Course)
	return m{"course": x.Course, "title": v.Title, "version": v.Version.Version, "percent": v.state.Percent(), "lessons_done": v.state.LessonsDone, "lessons_total": v.state.LessonsTotal, "studied_at": date(last), "at": v.place().Lesson, "lessons": lessons}, nil
}

// response brings an answer given on a command line into the shape the reader stores: choices and text as strings.
func response(q *learn.Question, raw json.RawMessage) (json.RawMessage, error) {
	raw = bytes.TrimSpace(raw)
	switch q.Type {
	case "multiple_select", "ordering":
		var one string
		if json.Unmarshal(raw, &one) == nil {
			parts := []string{}
			for _, p := range strings.Split(one, ",") {
				if p = strings.TrimSpace(p); p != "" {
					parts = append(parts, p)
				}
			}
			raw, _ = json.Marshal(parts)
		}
	case "matching", "matrix", "manipulative", "observation":
	default:
		if len(raw) > 0 && raw[0] != '"' && raw[0] != '{' && raw[0] != '[' && string(raw) != "null" {
			raw, _ = json.Marshal(string(raw))
		}
	}
	if !q.Usable(raw, pack.Evaluate) {
		var ids []string
		for _, set := range [][]learn.Item{q.Options, q.Premises, q.Responses, q.Items} {
			for _, it := range set {
				ids = append(ids, it.ID)
			}
		}
		msg := "that answer doesn't fit this " + strings.ReplaceAll(q.Type, "_", " ") + " question"
		if v := pack.Evaluate(q, raw); ids == nil && v.Invalid && len(v.Feedback) > 0 {
			msg += ": " + v.Feedback[0]
		}
		if ids != nil {
			msg += "; the ids are " + strings.Join(ids, ", ")
		}
		return nil, sol.Errorf("bad_request", msg)
	}
	return raw, nil
}

func (v *view) info() store.Info { return store.Info{ID: v.ID, Title: v.Title} }

func (a *App) actAnswer(ctx context.Context, x args, dry bool) (any, error) {
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, err
	}
	l, ac, err := v.activity(x.Lesson, x.Activity)
	if err != nil {
		return nil, err
	}
	q := ac.Question(x.Question)
	if q == nil {
		return nil, sol.Errorf("not_found", "activity “"+ac.ID+"” has no question “"+x.Question+"”")
	}
	raw, err := response(q, x.Response)
	if err != nil {
		return nil, err
	}
	key := learn.Key(l.ID, ac.ID, q.ID)
	ans := v.changed(key, raw, a.store.Now())
	out := m{"course": x.Course, "question": key, "kept": true}
	if ac.Type != "assessment" && !x.Keep {
		var got learn.Verdict
		ans, got = ans.Check(ac, q, pack.Evaluate)
		out["complete"], out["correct"], out["earned"], out["points"] = got.Complete, got.Correct, got.Earned, q.Points
		if len(got.Feedback) > 0 {
			out["feedback"] = got.Feedback
		}
		if q.Explanation != "" && got.Complete {
			out["explanation"] = q.Explanation
		}
		if q.Solution != "" && got.Complete {
			out["solution"] = q.Solution
		}
	}
	if dry {
		return out, nil
	}
	return out, a.store.Write(ctx, x.Course, store.Set{store.KeyAnswer + key: ans, store.KeyInfo: v.info(), store.KeyPlace: store.Place{Lesson: l.ID, Activity: ac.ID}})
}

// changed is the stored answer with a new response in it.
func (v *view) changed(key string, raw json.RawMessage, now time.Time) learn.Answer {
	old := v.records.Answers[key]
	if bytes.Equal(old.Response, raw) {
		return old
	}
	return learn.Answer{Response: raw, Attempts: old.Attempts, Done: old.Done, Changed: now.UnixMilli()}
}

// submit scores an assessment from the saved answers.
func (a *App) submit(ctx context.Context, v *view, l *learn.Lesson, ac *learn.Activity, dry bool) (learn.AssessmentState, []string, error) {
	got, missing := learn.Submit(v.Key, l, ac, v.records, pack.Evaluate, a.store.Now())
	if len(missing) > 0 {
		return learn.AssessmentState{}, missing, nil
	}
	key := learn.Key(l.ID, ac.ID)
	set := store.Set{store.KeyAssessment + key: got, store.KeyInfo: v.info(), store.KeyPlace: store.Place{Lesson: l.ID, Activity: ac.ID}}
	for _, q := range learn.Order(v.Key, l, ac) {
		k := learn.Key(key, q.ID)
		if ans, ok := v.records.Answers[k]; ok {
			if ans, _ = ans.Check(ac, q, pack.Evaluate); q.Manual() {
				ans.Checked = false
			}
			set[store.KeyAnswer+k] = ans
			v.records.Answers[k] = ans
		}
	}
	v.records.Assessments[key] = got
	st := learn.Derive(v.Key, v.course, v.records, pack.Evaluate)
	if dry {
		return st.Assessments[key], nil, nil
	}
	return st.Assessments[key], nil, a.store.Write(ctx, v.Key, set)
}

func (a *App) actSubmit(ctx context.Context, x args, dry bool) (any, error) {
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, err
	}
	l, ac, err := v.activity(x.Lesson, x.Activity)
	if err != nil {
		return nil, err
	}
	switch ac.Type {
	case "assessment":
		st, missing, err := a.submit(ctx, v, l, ac, dry)
		if err != nil {
			return nil, err
		}
		if len(missing) > 0 {
			return nil, sol.Errorf("conflict", "answer these first: "+strings.Join(missing, ", "))
		}
		return st, nil
	case "assignment":
		h := learn.Handin{URL: strings.TrimSpace(x.URL), At: a.store.Now().UnixMilli()}
		if x.Text != nil {
			h.Text = *x.Text
		}
		type local struct {
			learn.File
			data []byte
		}
		var files []local
		for _, p := range x.Files {
			if err := fullPath(p); err != nil {
				return nil, err
			}
			b, err := readFile(p, maxHandin)
			if err != nil {
				return nil, err
			}
			files = append(files, local{learn.File{Name: filepath.Base(p), Size: int64(len(b)), Type: mediaType(p)}, b})
		}
		for _, f := range files {
			h.Files = append(h.Files, f.File)
		}
		if err := checkHandin(ac, h); err != nil {
			return nil, err
		}
		out := m{"course": x.Course, "activity": learn.Key(l.ID, ac.ID), "text": len(h.Text), "url": h.URL, "files": len(h.Files)}
		if dry {
			return out, nil
		}
		for i, f := range files {
			info, err := a.store.API().PutBlob(ctx, bytes.NewReader(f.data), f.Name)
			if err != nil {
				return nil, err
			}
			h.Files[i].Blob = info.Hash
		}
		return out, a.store.Write(ctx, x.Course, store.Set{store.KeyHandin + learn.Key(l.ID, ac.ID): h, store.KeyInfo: v.info()})
	}
	return nil, sol.Errorf("bad_request", "only assessments and assignments are submitted")
}

const maxHandin = 256 << 20

func mediaType(name string) string {
	t, _, _ := strings.Cut(mime.TypeByExtension(strings.ToLower(filepath.Ext(name))), ";")
	return t
}

// checkHandin holds what is handed in against what the assignment asks for.
func checkHandin(ac *learn.Activity, h learn.Handin) error {
	s := ac.Submission
	if s == nil {
		s = &learn.Submission{Modes: []string{"text", "url", "file"}}
	}
	bad := func(f string, v ...any) error { return sol.Errorf("bad_request", fmt.Sprintf(f, v...)) }
	has := func(mode string) bool { return slices.Contains(s.Modes, mode) }
	if h.URL != "" {
		if u, err := url.Parse(h.URL); err != nil || u.Scheme != "http" && u.Scheme != "https" || u.Host == "" {
			return bad("the link has to start with https:// or http://")
		}
	}
	if strings.TrimSpace(h.Text) != "" && !has("text") || h.URL != "" && !has("url") || len(h.Files) > 0 && !has("file") {
		return bad("this assignment takes %s", strings.Join(s.Modes, ", "))
	}
	if strings.TrimSpace(h.Text) == "" && h.URL == "" && len(h.Files) == 0 {
		return bad("there is nothing to hand in yet: this assignment takes %s", strings.Join(s.Modes, ", "))
	}
	if len(h.Files) < s.MinimumFiles {
		return bad("this assignment wants at least %d files", s.MinimumFiles)
	}
	if s.MaximumFiles > 0 && len(h.Files) > s.MaximumFiles {
		return bad("this assignment takes at most %d files", s.MaximumFiles)
	}
	for _, f := range h.Files {
		if s.MaximumFileSize > 0 && f.Size > s.MaximumFileSize {
			return bad("%s is larger than this assignment allows", f.Name)
		}
		if len(s.AcceptedMediaTypes) > 0 && !slices.ContainsFunc(s.AcceptedMediaTypes, func(want string) bool {
			return strings.EqualFold(want, f.Type) || strings.HasSuffix(want, "/*") && strings.HasPrefix(f.Type, want[:len(want)-1])
		}) {
			return bad("%s is not one of the file types this assignment takes: %s", f.Name, strings.Join(s.AcceptedMediaTypes, ", "))
		}
	}
	return nil
}

func (a *App) actComplete(ctx context.Context, x args, dry bool) (any, error) {
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, err
	}
	l, ac, err := v.activity(x.Lesson, x.Activity)
	if err != nil {
		return nil, err
	}
	if ac.Type != "notes" && ac.Evaluation != "ungraded" {
		return nil, sol.Errorf("bad_request", "only notes are marked as read; other activities are done when their questions are")
	}
	key := learn.Key(l.ID, ac.ID)
	set := store.Set{store.KeyDone + key: true, store.KeyViewed + key: true, store.KeyInfo: v.info()}
	if x.Undo {
		set = store.Set{store.KeyDone + key: nil}
	}
	if !dry {
		if err := a.store.Write(ctx, x.Course, set); err != nil {
			return nil, err
		}
	}
	return m{"course": x.Course, "activity": key, "done": !x.Undo}, nil
}

func (a *App) actRestart(ctx context.Context, x args, dry bool) (any, error) {
	if _, err := a.store.Course(x.Course); err != nil && len(a.store.Values(x.Course)) == 0 {
		return nil, err
	}
	r := store.Decode(a.store.Values(x.Course))
	out := m{"course": x.Course, "answers": len(r.Answers), "assessments": len(r.Assessments), "handed_in": len(r.Handins)}
	if dry {
		return out, nil
	}
	return out, a.store.Reset(ctx, x.Course, false)
}

// Mark is a bookmark or a note as listed.
type Mark struct {
	ID          string `json:"id"`
	Course      string `json:"course"`
	CourseTitle string `json:"course_title"`
	Lesson      string `json:"lesson"`
	Activity    string `json:"activity,omitempty"`
	Title       string `json:"title"`
	Quote       string `json:"quote,omitempty"`
	Text        string `json:"text,omitempty"`
	At          string `json:"at"`
	Path        string `json:"path"`
	Gone        bool   `json:"gone,omitempty"` // the course no longer has that place
}

func (a *App) marks(ctx context.Context, key, prefix string) ([]Mark, error) {
	keys := a.store.RecordKeys()
	if key != "" {
		if _, err := a.store.Course(key); err != nil {
			return nil, err
		}
		keys = []string{key}
	}
	out := []Mark{}
	for _, k := range keys {
		v, err := a.view(ctx, k)
		if err != nil {
			continue
		}
		for name, raw := range v.vals {
			id, ok := strings.CutPrefix(name, prefix)
			if !ok {
				continue
			}
			x := Mark{ID: id, Course: k, CourseTitle: v.Title}
			if prefix == store.KeyBookmark {
				var b store.Bookmark
				if json.Unmarshal(raw, &b) != nil {
					continue
				}
				x.Lesson, x.Activity, _ = strings.Cut(id, ":")
				x.Text, x.At = b.Label, date(b.At)
			} else {
				var n store.Note
				if json.Unmarshal(raw, &n) != nil {
					continue
				}
				x.Lesson, x.Activity, x.Quote, x.Text, x.At = n.Lesson, n.Activity, n.Quote, n.Text, date(n.At)
			}
			x.Path = readPath(k, x.Lesson, x.Activity)
			if l := v.course.Lesson(x.Lesson); l != nil {
				x.Title = l.Title
				if x.Activity != "" {
					if ac := l.Activity(x.Activity); ac == nil {
						x.Gone = true
					} else if ac.Title != "" {
						x.Title += ": " + ac.Title
					}
				}
			} else {
				x.Gone, x.Title = true, x.Lesson
			}
			out = append(out, x)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].At > out[j].At || out[i].At == out[j].At && out[i].ID < out[j].ID
	})
	return out, nil
}

func (a *App) actBookmarks(ctx context.Context, x args, _ bool) (any, error) {
	return a.marks(ctx, x.Course, store.KeyBookmark)
}

func (a *App) at(ctx context.Context, x args) (*view, string, error) {
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, "", err
	}
	if x.Activity == "" {
		l, err := v.lesson(x.Lesson)
		if err != nil {
			return nil, "", err
		}
		return v, l.ID, nil
	}
	l, ac, err := v.activity(x.Lesson, x.Activity)
	if err != nil {
		return nil, "", err
	}
	return v, learn.Key(l.ID, ac.ID), nil
}

func (a *App) actBookmark(ctx context.Context, x args, dry bool) (any, error) {
	v, key, err := a.at(ctx, x)
	if err != nil {
		return nil, err
	}
	if !dry {
		err = a.store.Write(ctx, x.Course, store.Set{store.KeyBookmark + key: store.Bookmark{Label: x.Label, At: a.store.Now().UnixMilli()}, store.KeyInfo: v.info()})
	}
	return m{"course": x.Course, "bookmark": key}, err
}

func (a *App) actUnbookmark(ctx context.Context, x args, dry bool) (any, error) {
	key := x.Lesson
	if x.Activity != "" {
		key = learn.Key(x.Lesson, x.Activity)
	}
	if a.store.Values(x.Course)[store.KeyBookmark+key] == nil {
		return nil, sol.Errorf("not_found", "there is no bookmark there")
	}
	if !dry {
		if err := a.store.Write(ctx, x.Course, store.Set{store.KeyBookmark + key: nil}); err != nil {
			return nil, err
		}
	}
	return m{"course": x.Course, "removed": key}, nil
}

func (a *App) actNotes(ctx context.Context, x args, _ bool) (any, error) {
	all, err := a.marks(ctx, x.Course, store.KeyNote)
	if x.Lesson != "" {
		all = slices.DeleteFunc(all, func(n Mark) bool { return n.Lesson != x.Lesson })
	}
	return all, err
}

func (a *App) actNote(ctx context.Context, x args, dry bool) (any, error) {
	v, _, err := a.at(ctx, x)
	if err != nil {
		return nil, err
	}
	n := store.Note{Lesson: x.Lesson, Activity: x.Activity, Quote: x.Quote, At: a.store.Now().UnixMilli()}
	if x.Text != nil {
		n.Text = *x.Text
	}
	id := x.ID
	if id != "" {
		var old store.Note
		if json.Unmarshal(v.vals[store.KeyNote+id], &old) != nil {
			return nil, sol.Errorf("not_found", "there is no such note")
		}
		n.At = old.At
		if n.Quote == "" {
			n.Quote = old.Quote
		}
		if n.Activity == "" {
			n.Activity = old.Activity
		}
	} else {
		id = store.Sum([]byte(fmt.Sprint(time.Now().UnixNano(), n)))[:12]
	}
	if n.Quote == "" && strings.TrimSpace(n.Text) == "" {
		return nil, sol.Errorf("bad_request", "a note needs text or words from the lesson")
	}
	if !dry {
		err = a.store.Write(ctx, x.Course, store.Set{store.KeyNote + id: n, store.KeyInfo: v.info()})
	}
	return m{"course": x.Course, "id": id}, err
}

func (a *App) actNoteRemove(ctx context.Context, x args, dry bool) (any, error) {
	if a.store.Values(x.Course)[store.KeyNote+x.ID] == nil {
		return nil, sol.Errorf("not_found", "there is no such note")
	}
	if !dry {
		if err := a.store.Write(ctx, x.Course, store.Set{store.KeyNote + x.ID: nil}); err != nil {
			return nil, err
		}
	}
	return m{"course": x.Course, "removed": x.ID}, nil
}

// ReviewRow is something a person has to judge.
type ReviewRow struct {
	Course   string        `json:"course"`
	Lesson   string        `json:"lesson"`
	Activity string        `json:"activity"`
	Question string        `json:"question,omitempty"`
	Title    string        `json:"title"`
	Rubric   *learn.Rubric `json:"rubric,omitempty"`
	Answer   any           `json:"answer,omitempty"`
	Review   *learn.Review `json:"review,omitempty"`
	Points   float64       `json:"points"`
	Of       float64       `json:"of"`
	Done     bool          `json:"done"`
	Path     string        `json:"path"`
}

func (v *view) reviews() []ReviewRow {
	var out []ReviewRow
	add := func(l *learn.Lesson, ac *learn.Activity, q *learn.Question, rubric string, points float64, answer any) {
		key := learn.Key(l.ID, ac.ID)
		r := ReviewRow{Course: v.Key, Lesson: l.ID, Activity: ac.ID, Title: l.Title, Rubric: v.course.Rubric(l, rubric), Answer: answer, Of: points, Path: readPath(v.Key, l.ID, ac.ID)}
		if ac.Title != "" {
			r.Title += ": " + ac.Title
		}
		if q != nil {
			r.Question = q.ID
			key = learn.Key(key, q.ID)
		}
		if rv, ok := v.records.Review(key); ok {
			r.Review = &rv
			got, of, ok := v.course.Fraction(l, rubric, points, rv)
			r.Points, r.Done = got, ok || rubric == "" && points == 0
			if ok {
				r.Of = of
			}
		}
		out = append(out, r)
	}
	for _, l := range v.course.Lessons() {
		for _, ac := range l.Activities {
			if h, ok := v.records.Handins[learn.Key(l.ID, ac.ID)]; ok && ac.Type == "assignment" && ac.Rubric != "" {
				add(l, ac, nil, ac.Rubric, 0, h)
			}
			for _, q := range ac.Questions {
				k := learn.Key(l.ID, ac.ID, q.ID)
				if s, ok := v.state.Questions[k]; ok && q.Manual() && s.Attempts > 0 {
					add(l, ac, q, q.Rubric, q.Points, s.Response)
				}
			}
		}
	}
	return out
}

func (a *App) actReviews(ctx context.Context, x args, _ bool) (any, error) {
	keys := []string{x.Course}
	if x.Course == "" {
		keys = keys[:0]
		for _, c := range a.store.Library() {
			keys = append(keys, c.Key)
		}
	}
	out := []ReviewRow{}
	for _, k := range keys {
		v, err := a.view(ctx, k)
		if err != nil {
			if x.Course != "" {
				return nil, err
			}
			continue
		}
		for _, r := range v.reviews() {
			if !x.Open || !r.Done {
				out = append(out, r)
			}
		}
	}
	return out, nil
}

// reviewed finds what a review is about: an assignment, or a question that a person judges.
func (v *view) reviewed(lesson, activity, question string) (*learn.Lesson, string, string, float64, error) {
	l, ac, err := v.activity(lesson, activity)
	if err != nil {
		return nil, "", "", 0, err
	}
	if question == "" {
		if ac.Type != "assignment" {
			return nil, "", "", 0, sol.Errorf("bad_request", "say which question")
		}
		return l, learn.Key(l.ID, ac.ID), ac.Rubric, 0, nil
	}
	q := ac.Question(question)
	if q == nil || !q.Manual() {
		return nil, "", "", 0, sol.Errorf("bad_request", "that is not a question a person judges")
	}
	return l, learn.Key(l.ID, ac.ID, q.ID), q.Rubric, q.Points, nil
}

// checkReview keeps what fits the rubric, or the points when there is none, and refuses what can't be.
func (v *view) checkReview(l *learn.Lesson, rubric string, points float64, r learn.Review) (learn.Review, error) {
	rb := v.course.Rubric(l, rubric)
	if rb == nil {
		r.Levels = nil
		if r.Points != nil && (*r.Points < 0 || *r.Points > points) {
			return r, sol.Errorf("bad_request", fmt.Sprintf("points go from 0 to %g", points))
		}
		return r, nil
	}
	r.Points = nil
	for c, lv := range r.Levels {
		if !slices.ContainsFunc(rb.Criteria, func(cr learn.Criterion) bool {
			return cr.ID == c && slices.ContainsFunc(cr.Levels, func(y learn.Level) bool { return y.ID == lv })
		}) {
			return r, sol.Errorf("bad_request", "the rubric has no level “"+lv+"” for “"+c+"”")
		}
	}
	return r, nil
}

func (a *App) actReview(ctx context.Context, x args, dry bool) (any, error) {
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, err
	}
	l, key, rubric, points, err := v.reviewed(x.Lesson, x.Activity, x.Question)
	if err != nil {
		return nil, err
	}
	r, err := v.checkReview(l, rubric, points, learn.Review{Levels: x.Levels, Points: x.Points, Note: x.Note, At: a.store.Now().UnixMilli()})
	if err != nil {
		return nil, err
	}
	got, of, done := v.course.Fraction(l, rubric, points, r)
	out := m{"course": x.Course, "reviewed": key, "points": got, "of": of, "complete": done}
	if dry {
		return out, nil
	}
	return out, a.store.Write(ctx, x.Course, store.Set{store.KeyReview + key: r, store.KeyInfo: v.info()})
}

func (a *App) actReviewClear(ctx context.Context, x args, dry bool) (any, error) {
	v, err := a.view(ctx, x.Course)
	if err != nil {
		return nil, err
	}
	_, key, _, _, err := v.reviewed(x.Lesson, x.Activity, x.Question)
	if err != nil {
		return nil, err
	}
	if !dry {
		err = a.store.Write(ctx, x.Course, store.Set{store.KeyReview + key: nil})
	}
	return m{"course": x.Course, "cleared": key}, err
}

func (a *App) actShare(ctx context.Context, x args, dry bool) (any, error) {
	c, err := a.store.Course(x.Course)
	if err != nil {
		return nil, err
	}
	var ids, names []string
	for _, p := range x.People {
		who, err := a.store.Person(ctx, p)
		if err != nil {
			return nil, err
		}
		ids, names = append(ids, who.ID), append(names, who.DisplayName())
	}
	if len(ids) == 0 {
		return nil, sol.Errorf("bad_request", "say with whom")
	}
	out := m{"course": x.Course, "title": c.Title, "version": c.Version.Version, "people": names}
	if dry {
		return out, nil
	}
	return out, a.store.Share(ctx, x.Course, ids)
}

func (a *App) actUnshare(ctx context.Context, x args, dry bool) (any, error) {
	var ids []string
	for _, p := range x.People {
		who, err := a.store.Person(ctx, p)
		if err != nil {
			return nil, err
		}
		ids = append(ids, who.ID)
	}
	shared, err := a.store.Shared(ctx)
	if err != nil {
		return nil, err
	}
	names := []string{}
	for _, o := range shared {
		if o.Key == x.Course && (len(ids) == 0 || slices.Contains(ids, o.Person)) {
			names = append(names, o.Name)
		}
	}
	if !dry {
		if _, err := a.store.Unshare(ctx, x.Course, ids); err != nil {
			return nil, err
		}
	}
	return m{"course": x.Course, "people": names}, nil
}

// ShareRow is one course and one person.
type ShareRow struct {
	Direction string `json:"direction"` // in or out
	store.Offer
}

func (a *App) shares(ctx context.Context) ([]ShareRow, error) {
	in, err := a.store.Received(ctx)
	if err != nil {
		return nil, err
	}
	sent, err := a.store.Shared(ctx)
	if err != nil {
		return nil, err
	}
	out := []ShareRow{}
	for _, o := range in {
		out = append(out, ShareRow{"in", o})
	}
	for _, o := range sent {
		if c, err := a.store.Course(o.Key); err == nil && c.Blob != o.Blob {
			o.State = "older" // the library has another version than the one shared
		}
		out = append(out, ShareRow{"out", o})
	}
	return out, nil
}

func (a *App) actShares(ctx context.Context, _ args, _ bool) (any, error) { return a.shares(ctx) }

func (a *App) actTake(ctx context.Context, x args, dry bool) (any, error) {
	who, err := a.store.Person(ctx, x.From)
	if err != nil {
		return nil, err
	}
	in, err := a.store.Received(ctx)
	if err != nil {
		return nil, err
	}
	for _, o := range in {
		if o.Person == who.ID && o.Key == x.Course {
			b, err := a.store.ReadBlob(ctx, o.Blob, who.ID, pack.MaxArchive)
			if err != nil {
				if errors.Is(err, sol.ErrUnavailable) || errors.Is(err, sol.ErrNotFound) {
					return nil, sol.Errorf("unavailable", who.DisplayName()+"'s Sol can't be reached right now. Try again when it is online")
				}
				return nil, err
			}
			return a.install(ctx, b, cmp.Or(o.File, "course.mcf.zip"), "share", who.ID, x.Update, x.Copy, dry)
		}
	}
	return nil, sol.Errorf("not_found", who.DisplayName()+" doesn't share that course with you")
}

func (a *App) actBackup(ctx context.Context, x args, dry bool) (any, error) {
	if err := canWrite(x.Path); err != nil {
		return nil, err
	}
	keys := a.store.RecordKeys()
	if x.Course != "" {
		if !slices.Contains(keys, x.Course) {
			return nil, sol.Errorf("not_found", "there are no records for that course")
		}
		keys = []string{x.Course}
	}
	out := m{"path": x.Path, "courses": len(keys)}
	if dry {
		return out, nil
	}
	n, err := writeNew(x.Path, func(w io.Writer) error { return a.store.Backup(ctx, w, x.Course) })
	out["size"] = n
	return out, err
}

func (a *App) actRestore(ctx context.Context, x args, dry bool) (any, error) {
	var b []byte
	var err error
	if x.File != "" {
		b, err = a.store.Kept(x.File)
	} else if err = fullPath(x.Path); err == nil {
		b, err = readFile(x.Path, store.MaxBackup)
	}
	if err != nil {
		return nil, err
	}
	return a.store.Restore(ctx, b, dry)
}
