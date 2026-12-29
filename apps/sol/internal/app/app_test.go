package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/apv022/sol/sdk/go/sol"
	"github.com/apv022/sol/sdk/go/sol/memsol"

	"github.com/apv022/theoria/apps/sol/internal/pack"
	"github.com/apv022/theoria/apps/sol/internal/store"
)

const sources = "../../testdata/"

var ctx = context.Background()

type person struct {
	t   *testing.T
	p   *memsol.Person
	app *App
	api sol.API
	dir string
}

func manifest(t *testing.T) *sol.Manifest {
	t.Helper()
	m, err := sol.LoadManifest("../../app.json")
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func start(t *testing.T, p *memsol.Person) *person {
	t.Helper()
	m := manifest(t)
	c, stop := context.WithCancel(ctx)
	t.Cleanup(stop)
	dir := t.TempDir()
	a, err := New(c, p.Client(store.App), m, fstest.MapFS{"index.html": {Data: []byte("<!doctype html><title>page</title>")}, "assets/a.js": {Data: []byte("1")}}, dir)
	if err != nil {
		t.Fatal(err)
	}
	p.Install(m, a)
	return &person{t, p, a, p.Client(store.App), t.TempDir()}
}

func newPerson(t *testing.T) *person { return start(t, memsol.New().AddPerson("Ann")) }

// try calls an action the way sol do does, through the manifest's schema and Sol.
func (p *person) try(action string, in m, dry bool) (json.RawMessage, error) {
	if in == nil {
		in = m{}
	}
	b, _ := json.Marshal(in)
	r, err := p.api.CallAction(ctx, sol.ActionCall{Action: "theoria." + action, Args: b, DryRun: dry})
	return r.Output, err
}

func (p *person) do(action string, in m) (out m) {
	p.t.Helper()
	raw, err := p.try(action, in, false)
	if err != nil {
		p.t.Fatalf("%s: %v", action, err)
	}
	if json.Unmarshal(raw, &out) != nil {
		p.t.Fatalf("%s: %s", action, raw)
	}
	return
}

func (p *person) list(action string, in m) (out []m) {
	p.t.Helper()
	raw, err := p.try(action, in, false)
	if err != nil {
		p.t.Fatalf("%s: %v", action, err)
	}
	if json.Unmarshal(raw, &out) != nil {
		p.t.Fatalf("%s: %s", action, raw)
	}
	return
}

func (p *person) fails(code, action string, in m) string {
	p.t.Helper()
	raw, err := p.try(action, in, false)
	if e, ok := err.(*sol.Error); !ok || e.Code != code {
		p.t.Fatalf("%s: want %s, got %v %s", action, code, err, raw)
	}
	return err.Error()
}

// variant copies a source with some text replaced.
func variant(t *testing.T, name string, swap ...string) string {
	t.Helper()
	dir := t.TempDir()
	files, err := pack.ReadDir(sources + name)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		b := []byte(strings.NewReplacer(swap...).Replace(string(f.Data)))
		p := filepath.Join(dir, f.Path)
		_ = os.MkdirAll(filepath.Dir(p), 0o700)
		if err := os.WriteFile(p, b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func abs(t *testing.T, p string) string {
	t.Helper()
	p, err := filepath.Abs(p)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestEveryActionHasAHandler(t *testing.T) {
	p := newPerson(t)
	if x := p.app.Missing(); len(x) > 0 {
		t.Error("no handler for", x)
	}
	if len(p.app.calls) != len(manifest(t).Actions) {
		t.Errorf("%d handlers, %d actions", len(p.app.calls), len(manifest(t).Actions))
	}
}

// sol do keeps these flags for itself, so an action that calls a parameter so can't be given it in a terminal.
func TestNoParameterIsAFlagOfSol(t *testing.T) {
	for _, s := range manifest(t).Actions {
		if s.Input == nil {
			continue
		}
		for _, flag := range []string{"args", "json", "dry-run", "person", "as-agent", "dir", "help"} {
			if _, ok := s.Input.Properties[flag]; ok {
				t.Errorf("%s: --%s means something else to sol do", s.Name, flag)
			}
		}
	}
}

const tour = "feature-showcase"

func q(activity, question string, response any) m {
	return m{"course": tour, "lesson": "features", "activity": activity, "question": question, "response": response}
}

func TestStudyACourse(t *testing.T) {
	p := newPerson(t)
	p.do("import", m{"path": abs(t, sources+tour)})
	row := p.list("library", nil)[0]
	if row["key"] != tour || row["percent"] != 0.0 || row["started"] != false || row["questions"] != 10.0 {
		t.Fatalf("library: %v", row)
	}
	show := p.do("show", m{"course": tour, "lesson": "features"})
	if strings.Contains(fmt.Sprint(show), "Readers interpret source") {
		t.Error("the lesson gives an explanation away")
	}
	right := map[string]any{"mc": "a", "ms": "a, b", "tf": true, "num": 50, "short": " modular curriculum format ", "match": m{"notes": "instruction", "practice": "formative", "assessment": "evaluative"},
		"order": []string{"course", "chapter", "lesson", "activity"}}
	for id, r := range right {
		if out := p.do("answer", q("question-showcase", id, r)); out["correct"] != true || out["earned"] != 1.0 {
			t.Errorf("%s: %v", id, out)
		}
	}
	if out := p.do("answer", q("question-showcase", "mc", "b")); out["correct"] != false {
		t.Errorf("a wrong answer: %v", out)
	}
	if out := p.do("answer", q("question-showcase", "ms", []string{"a", "c"})); out["correct"] != false || out["earned"] != 0.0 {
		t.Errorf("one right and one wrong: %v", out)
	}
	if out := p.do("answer", q("question-showcase", "ms", []string{"a"})); out["earned"] != 0.5 {
		t.Errorf("half of it: %v", out)
	}
	if msg := p.fails("bad_request", "answer", q("question-showcase", "mc", "z")); !strings.Contains(msg, "a, b") {
		t.Errorf("an option that isn't there: %s", msg)
	}
	if out := p.do("answer", q("question-showcase", "reflection", "Too short.")); out["complete"] != false || out["feedback"] == nil {
		t.Errorf("a short reflection: %v", out)
	}
	p.fails("not_found", "answer", q("question-showcase", "nope", "a"))
	p.fails("not_found", "answer", m{"course": "nope", "lesson": "l", "activity": "a", "question": "q", "response": 1})

	where := m{"course": tour, "lesson": "features", "activity": "assessment-showcase"}
	if msg := p.fails("conflict", "submit", where); !strings.Contains(msg, "assessed") {
		t.Error(msg)
	}
	if out := p.do("answer", q("assessment-showcase", "assessed", false)); out["correct"] != nil {
		t.Errorf("an assessment told the verdict before it was submitted: %v", out)
	}
	if out := p.do("submit", where); out["score"] != 0.0 || out["passed"] != false {
		t.Errorf("failed: %v", out)
	}
	p.do("answer", q("assessment-showcase", "assessed", true))
	if out := p.do("submit", where); out["score"] != 1.0 || out["passed"] != true || out["attempts"] != 2.0 {
		t.Errorf("passed: %v", out)
	}
	if x := p.do("progress", m{"course": tour}); x["percent"] != 0.0 {
		t.Errorf("the notes were not viewed: %v", x)
	}
	p.do("complete", m{"course": tour, "lesson": "features", "activity": "rich-content"})
	if x := p.do("progress", m{"course": tour}); x["percent"] != 100.0 || x["at"] != "features" {
		t.Errorf("progress: %v", x)
	}

	// Assignment: what doesn't fit is refused, what fits is kept as a blob.
	file := filepath.Join(p.dir, "essay.txt")
	_ = os.WriteFile(file, []byte("my essay"), 0o600)
	pdf := filepath.Join(p.dir, "x.exe")
	_ = os.WriteFile(pdf, []byte("MZ"), 0o600)
	hand := m{"course": tour, "lesson": "features", "activity": "portability-assignment"}
	with := func(k string, v any) m {
		c := m{k: v}
		for a, b := range hand {
			c[a] = b
		}
		return c
	}
	p.fails("bad_request", "submit", hand)
	p.fails("bad_request", "submit", with("url", "https://example.org"))
	p.fails("bad_request", "submit", with("files", []string{pdf}))
	p.fails("bad_request", "submit", with("files", []string{file, file}))
	p.do("submit", with("files", []string{file}))
	r := p.list("review.list", m{"open": true})
	if len(r) != 1 || r[0]["rubric"] == nil {
		t.Fatalf("to review: %v", r)
	}
	p.fails("bad_request", "review.save", with("levels", m{"concept": "nope"}))
	if out := p.do("review.save", with("levels", m{"concept": "developing"})); out["points"] != 1.0 || out["of"] != 2.0 || out["complete"] != true {
		t.Errorf("review: %v", out)
	}
	if r = p.list("review.list", m{"open": true}); len(r) != 0 {
		t.Errorf("still open: %v", r)
	}
	p.do("review.clear", hand)

	// A second start of the app knows all of it.
	again := start(t, p.p)
	if x := again.do("progress", m{"course": tour}); x["percent"] != 100.0 {
		t.Errorf("after a restart: %v", x)
	}
	out := p.do("restart", m{"course": tour})
	if x := p.do("progress", m{"course": tour}); x["percent"] != 0.0 || out["answers"] != 9.0 {
		t.Errorf("after starting again: %v %v", out, x)
	}
}

func TestUpdateKeepsProgress(t *testing.T) {
	p := newPerson(t)
	src := abs(t, sources+tour)
	p.do("import", m{"path": src})
	p.do("answer", q("question-showcase", "num", 50))
	p.do("answer", q("question-showcase", "mc", "a"))
	next := variant(t, tour, `version: "1.1.0"`, `version: "1.2.0"`, "answer: 50", "answer: 51", "- id: a\n    text: \"A\"\n    feedback", "- id: aa\n    text: \"A\"\n    feedback", "answer: a\n", "answer: aa\n")
	if msg := p.fails("conflict", "import", m{"path": next}); !strings.Contains(msg, "update") {
		t.Error(msg)
	}
	raw, err := p.try("import", m{"path": next, "update": true}, true)
	if err != nil || !strings.Contains(string(raw), `"answers_that_no_longer_fit":1`) || p.list("library", nil)[0]["version"] != "1.1.0" {
		t.Fatalf("dry run: %s %v", raw, err)
	}
	p.do("import", m{"path": next, "update": true})
	pr, err := p.app.progress(ctx, tour)
	if err != nil {
		t.Fatal(err)
	}
	qs := pr["questions"].(map[string]m)
	if c := qs["features:question-showcase:num"]["correct"].(*bool); *c {
		t.Error("the corrected answer key didn't reach the old answer")
	}
	if qs["features:question-showcase:mc"] != nil {
		t.Error("an answer that no longer exists is shown")
	}
	out := p.do("rollback", m{"course": tour})
	if out["to"] != "1.1.0" {
		t.Error(out)
	}
	pr, _ = p.app.progress(ctx, tour)
	if len(pr["questions"].(map[string]m)) != 2 {
		t.Error("going back lost an answer")
	}
	if x := p.do("import", m{"path": src}); x["did"] != "nothing" {
		t.Errorf("the same file again: %v", x)
	}
	if x := p.do("import", m{"path": variant(t, tour, "Core features", "Other"), "copy": true}); x["key"] != tour+"~2" {
		t.Errorf("a copy: %v", x)
	}
	p.do("remove", m{"course": tour})
	p.do("import", m{"path": src})
	pr, _ = p.app.progress(ctx, tour)
	if len(pr["questions"].(map[string]m)) != 2 {
		t.Error("removing and adding again lost the answers")
	}
	p.do("remove", m{"course": tour, "records": true})
	if len(p.app.store.Values(tour)) != 0 {
		t.Error("the records should be gone")
	}
}

func TestInvalidPackages(t *testing.T) {
	p := newPerson(t)
	zipped := func(files ...pack.File) string {
		b, err := pack.Zip(files)
		if err != nil {
			t.Fatal(err)
		}
		f := filepath.Join(t.TempDir(), "x.mcf.zip")
		_ = os.WriteFile(f, b, 0o600)
		return f
	}
	plain := filepath.Join(p.dir, "a.zip")
	_ = os.WriteFile(plain, []byte("not a zip"), 0o600)
	for name, path := range map[string]string{"not a zip": plain, "empty": zipped(), "escape": zipped(pack.File{Path: "../x", Data: []byte("x")}), "no manifest": zipped(pack.File{Path: "a.txt", Data: []byte("x")}),
		"broken yaml": zipped(pack.File{Path: "manifest.yaml", Data: []byte("mcf: [")}), "broken lesson": variant(t, tour, "type: true_false", "type: maybe")} {
		out := p.do("validate", m{"path": path})
		if out["valid"] != false || len(out["diagnostics"].([]any)) == 0 {
			t.Errorf("%s: %v", name, out)
		}
		p.fails("bad_request", "import", m{"path": path})
	}
	p.fails("bad_request", "import", m{"path": "relative.zip"})
	p.fails("not_found", "import", m{"path": "/nowhere/at/all"})
	p.fails("bad_request", "import", m{})
	if len(p.list("library", nil)) != 0 {
		t.Error("something was added")
	}
}

func TestExportGivesTheSameFile(t *testing.T) {
	p := newPerson(t)
	files, err := pack.ReadDir(sources + tour)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := pack.Zip(files)
	in, out := filepath.Join(p.dir, "in.mcf.zip"), filepath.Join(p.dir, "out.mcf.zip")
	_ = os.WriteFile(in, b, 0o600)
	p.do("import", m{"path": in})
	if _, err := p.try("export", m{"course": tour, "path": out}, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(out); err == nil {
		t.Error("a dry run wrote a file")
	}
	p.do("export", m{"course": tour, "path": out})
	if got, _ := os.ReadFile(out); !bytes.Equal(got, b) {
		t.Error("not the same bytes")
	}
	p.fails("conflict", "export", m{"course": tour, "path": out})
	p.fails("bad_request", "export", m{"course": tour, "path": "out.zip"})
}

func TestSearchMarksAndNotes(t *testing.T) {
	p := newPerson(t)
	p.do("import", m{"path": abs(t, sources+tour)})
	p.do("import", m{"path": abs(t, sources+"minimal")})
	hits := p.list("search", m{"query": "IMPLEMENTATION independent"})
	if len(hits) != 0 {
		t.Errorf("outcomes aren't lesson text: %v", hits)
	}
	hits = p.list("search", m{"query": "readable SOURCE"})
	if len(hits) != 1 || hits[0]["activity"] != "rich-content" && hits[0]["activity"] != "question-showcase" || !strings.Contains(hits[0]["path"].(string), "/read/feature-showcase/features#") {
		t.Errorf("hits: %v", hits)
	}
	if hits = p.list("search", m{"query": "core features"}); len(hits) != 1 || hits[0]["activity"] != nil {
		t.Errorf("by title: %v", hits)
	}
	if hits = p.list("search", m{"query": "readable", "course": "minimal-course"}); len(hits) != 0 {
		t.Errorf("in the other course: %v", hits)
	}
	p.do("bookmark.add", m{"course": tour, "lesson": "features", "activity": "rich-content"})
	p.do("bookmark.add", m{"course": tour, "lesson": "features", "label": "again"})
	p.fails("not_found", "bookmark.add", m{"course": tour, "lesson": "nope"})
	if x := p.list("bookmark.list", nil); len(x) != 2 {
		t.Errorf("bookmarks: %v", x)
	}
	p.do("bookmark.remove", m{"course": tour, "lesson": "features"})
	p.fails("not_found", "bookmark.remove", m{"course": tour, "lesson": "features"})
	id := p.do("note.save", m{"course": tour, "lesson": "features", "quote": "readable source", "text": "nice"})["id"]
	p.do("note.save", m{"course": tour, "lesson": "features", "id": id, "text": "very nice"})
	p.fails("bad_request", "note.save", m{"course": tour, "lesson": "features", "text": " "})
	if x := p.list("note.list", m{"course": tour}); len(x) != 1 || x[0]["text"] != "very nice" || x[0]["quote"] != "readable source" {
		t.Errorf("notes: %v", x)
	}
	p.do("note.remove", m{"course": tour, "id": id})
}

func TestDraftsByAction(t *testing.T) {
	p := newPerson(t)
	for _, kind := range []string{"course", "module", "lesson"} {
		d := p.do("draft.create", m{"title": "My " + kind + ": \"quotes\"", "kind": kind})
		if v := p.do("draft.validate", m{"draft": d["draft"]}); v["valid"] != true {
			t.Fatalf("an empty %s isn't valid: %v", kind, v)
		}
	}
	p.do("import", m{"path": abs(t, sources+tour)})
	d := p.do("draft.create", m{"course": tour})["draft"]
	file := "chapters/showcase/lessons/features.mcf"
	text := p.do("draft.show", m{"draft": d, "file": file})["text"].(string)
	if out := p.do("draft.write", m{"draft": d, "file": file, "text": "nonsense"}); out["valid"] != false || out["problem"] == "" {
		t.Errorf("nonsense: %v", out)
	}
	p.fails("bad_request", "draft.install", m{"draft": d})
	p.do("draft.write", m{"draft": d, "file": file, "text": strings.Replace(text, "Core features", "Better features", 1)})
	p.fails("bad_request", "draft.write", m{"draft": d, "file": "../x", "text": ""})
	if out := p.do("draft.install", m{"draft": d}); out["did"] != "update" {
		t.Errorf("install: %v", out)
	}
	if x := p.do("show", m{"course": tour}); !strings.Contains(fmt.Sprint(x), "Better features") {
		t.Error("the course is still the old one")
	}
	out := filepath.Join(p.dir, "draft.mcf.zip")
	p.do("draft.export", m{"draft": d, "path": out})
	if v := p.do("validate", m{"path": out}); v["valid"] != true {
		t.Errorf("exported: %v", v)
	}
	if n := len(p.list("draft.list", nil)); n != 4 {
		t.Errorf("%d drafts", n)
	}
	p.do("draft.remove", m{"draft": d})
	p.fails("not_found", "draft.show", m{"draft": d})
}

func TestShareBetweenPeople(t *testing.T) {
	n := memsol.New()
	a, b := n.AddPerson("Ann"), n.AddPerson("Ben")
	n.Pair(a, b)
	ann, ben := start(t, a), start(t, b)
	ann.do("import", m{"path": abs(t, sources+tour)})
	ann.do("answer", q("question-showcase", "mc", "a"))
	ann.fails("not_found", "share", m{"course": tour, "people": []string{"Zoe"}})
	ann.do("share", m{"course": tour, "people": []string{"Ben"}})
	var in []m
	for end := time.Now().Add(5 * time.Second); len(in) == 0 && time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		in = ben.list("shares", nil)
	}
	if len(in) != 1 || in[0]["direction"] != "in" || in[0]["state"] != "new" {
		t.Fatalf("shared with Ben: %v", in)
	}
	if len(ben.list("library", nil)) != 0 {
		t.Error("it was added without asking")
	}
	ben.do("take", m{"from": "Ann", "course": tour})
	if x := ben.do("progress", m{"course": tour}); x["percent"] != 0.0 || strings.Contains(fmt.Sprint(x), "right:1") {
		t.Errorf("Ben got Ann's answers: %v", x)
	}
	if x := ann.do("unshare", m{"course": tour}); fmt.Sprint(x["people"]) != "[Ben]" {
		t.Errorf("unshare: %v", x)
	}
	// Ben can't open Ann's app or its actions.
	r := httptest.NewRequest("GET", "/x/state", nil)
	r.Header.Set("Sol-Person", b.ID)
	w := httptest.NewRecorder()
	ann.app.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Errorf("Ben asked for Ann's page: %d", w.Code)
	}
}

func TestBackupAndRestoreByAction(t *testing.T) {
	p := newPerson(t)
	p.do("import", m{"path": abs(t, sources+tour)})
	p.do("answer", q("question-showcase", "mc", "a"))
	f := filepath.Join(p.dir, "b.zip")
	p.do("backup", m{"path": f})
	p.do("restart", m{"course": tour})
	if out := p.do("restore", m{"path": f}); out["courses"] != 1.0 {
		t.Error(out)
	}
	if x := p.do("progress", m{"course": tour}); !strings.Contains(fmt.Sprint(x), "right:1") {
		t.Errorf("after restoring: %v", x)
	}
	p.fails("bad_request", "restore", m{"path": abs(t, "app_test.go")})
}

func (p *person) web(method, path string, body io.Reader, head ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, body)
	r.Header.Set("Sol-Self", "1")
	r.Header.Set("Sol-Person", p.p.ID)
	r.Header.Set("X-Theoria", "1")
	for i := 0; i < len(head); i += 2 {
		r.Header.Set(head[i], head[i+1])
	}
	w := httptest.NewRecorder()
	p.app.ServeHTTP(w, r)
	return w
}

func TestThePage(t *testing.T) {
	p := newPerson(t)
	p.do("import", m{"path": abs(t, sources+tour)})
	for _, c := range []struct {
		method, path string
		head         []string
		want         int
	}{
		{"GET", "/", nil, 200}, {"GET", "/read/x/y", nil, 200}, {"GET", "/assets/a.js", nil, 200}, {"GET", "/assets/b.js", nil, 404}, {"GET", "/x/state", nil, 200}, {"GET", "/x/nope", nil, 404},
		{"GET", "/x/state", []string{"Sec-Fetch-Site", "cross-site"}, 403},
		{"GET", "/x/state", []string{"Sol-Agent", "agent-1"}, 403},
		{"GET", "/x/state", []string{"Sol-App", "other"}, 403},
		{"POST", "/x/do/theoria.remove", []string{"X-Theoria", ""}, 403},
		{"POST", "/x/do/theoria.nope", nil, 404},
		{"POST", "/x/do/theoria.share", nil, 400},
		{"POST", "/x/learn/" + tour, nil, 400},
	} {
		if w := p.web(c.method, c.path, nil, c.head...); w.Code != c.want {
			t.Errorf("%s %s %v: %d %s", c.method, c.path, c.head, w.Code, w.Body)
		}
	}
	w := p.web("GET", "/x/course/"+tour, nil)
	var pkg m
	if json.Unmarshal(w.Body.Bytes(), &pkg) != nil || pkg["id"] != tour {
		t.Fatalf("course: %d %.200s", w.Code, w.Body)
	}
	if w = p.web("GET", "/x/course/"+tour, nil, "If-None-Match", w.Header().Get("ETag")); w.Code != 304 {
		t.Errorf("again: %d", w.Code)
	}
	blob := strings.TrimPrefix(p.app.store.Library()[0].Blob, "sha256:")
	svg := "/x/asset/" + blob + "?p=assets/format-diagram.svg"
	if w = p.web("GET", svg, nil, "Sec-Fetch-Dest", "image"); w.Code != 200 || w.Header().Get("Content-Type") != "image/svg+xml" || w.Header().Get("Content-Disposition") != "" {
		t.Errorf("an image: %d %v", w.Code, w.Header())
	}
	for _, x := range []string{"document", "iframe", "script"} {
		if w = p.web("GET", svg, nil, "Sec-Fetch-Dest", x); !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment") {
			t.Errorf("as %s: %v", x, w.Header())
		}
	}
	if w = p.web("GET", "/x/asset/"+blob+"?p=manifest.yaml", nil); w.Header().Get("Content-Type") != "application/octet-stream" {
		t.Errorf("source as %v", w.Header())
	}
	if w = p.web("GET", "/x/asset/"+strings.Repeat("a", 64)+"?p=x.svg", nil); w.Code != 404 {
		t.Errorf("a blob that isn't a course: %d", w.Code)
	}
}

func TestWhatThePageStores(t *testing.T) {
	p := newPerson(t)
	p.do("import", m{"path": abs(t, sources+tour)})
	post := func(body string) (int, m) {
		w := p.web("POST", "/x/learn/"+tour, strings.NewReader(body))
		var out m
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	// A page that lies about a verdict is not believed.
	code, out := post(`{"set":{"q/features:question-showcase:mc":{"r":"b","check":true,"c":true,"d":true,"correct":true},"at":{"l":"features"}}}`)
	x, _ := out["questions"].(map[string]any)["features:question-showcase:mc"].(map[string]any)
	if code != 200 || x["correct"] != false || out["currentLessonId"] != "features" {
		t.Errorf("%d %v", code, x)
	}
	for _, bad := range []string{`{"set":{"q/features:question-showcase:nope":{"r":"b"}}}`, `{"set":{"zz":1}}`, `{"set":{"at":{"l":"nope"}}}`, `{"set":{"s/features:assessment-showcase":{"e":9,"p":9,"n":1}}}`,
		`{"set":{"f/features:portability-assignment":{"text":"x","files":[{"name":"a","size":1,"blob":"nope"}]}}}`, `{"set":{"m/features:nope":true}}`, `{"submit":"features:question-showcase"}`, `{`} {
		if code, out := post(bad); code < 400 {
			t.Errorf("%s: %d %v", bad, code, out)
		}
	}
	_, out = post(`{"submit":"features:assessment-showcase"}`)
	if fmt.Sprint(out["missing"]) != "[assessed]" {
		t.Errorf("missing: %v", out["missing"])
	}
	_, out = post(`{"set":{"q/features:assessment-showcase:assessed":{"r":"true","check":true,"n":7}},"submit":"features:assessment-showcase"}`)
	if s := out["assessments"].(map[string]any)["features:assessment-showcase"].(map[string]any); s["passed"] != true || s["attempts"] != 1.0 {
		t.Errorf("assessment: %v", s)
	}
}

func TestLiveChanges(t *testing.T) {
	p := newPerson(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Header.Set("Sol-Self", "1")
		p.app.ServeHTTP(w, r)
	}))
	defer srv.Close()
	c, stop := context.WithTimeout(ctx, 5*time.Second)
	defer stop()
	r, _ := http.NewRequestWithContext(c, "GET", srv.URL+"/x/events", nil)
	resp, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	got := make(chan string)
	go func() {
		buf := make([]byte, 4096)
		all := ""
		for !strings.Contains(all, `"library"`) {
			n, err := resp.Body.Read(buf)
			if err != nil {
				break
			}
			if all += string(buf[:n]); strings.Contains(all, "hello") && !strings.Contains(all, "change") {
				got <- "hello"
			}
		}
		got <- all
	}()
	<-got
	p.do("import", m{"path": abs(t, sources+tour)})
	if all := <-got; !strings.Contains(all, `"kind":"library","course":"feature-showcase"`) {
		t.Errorf("events: %s", all)
	}
}
