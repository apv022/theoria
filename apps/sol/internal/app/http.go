package app

import (
	"bytes"
	"cmp"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/learn"
	"github.com/apv022/theoria/apps/sol/internal/pack"
	"github.com/apv022/theoria/apps/sol/internal/store"
)

type static struct {
	body, gz []byte
	typ, tag string
	forever  bool
}

// load prepares the built page. Files under assets/ have their hash in their name.
func load(web fs.FS) (map[string]*static, error) {
	out := map[string]*static{}
	err := fs.WalkDir(web, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(path.Base(p), ".") {
			return err
		}
		b, err := fs.ReadFile(web, p)
		if err != nil {
			return err
		}
		f := &static{body: b, typ: webType(p), forever: strings.HasPrefix(p, "assets/")}
		sum := sha256.Sum256(b)
		f.tag = `"` + hex.EncodeToString(sum[:12]) + `"`
		if strings.HasPrefix(f.typ, "text/") || strings.Contains(f.typ, "svg") || strings.Contains(f.typ, "json") {
			var z bytes.Buffer
			zw, _ := gzip.NewWriterLevel(&z, gzip.BestCompression)
			_, _ = zw.Write(b)
			_ = zw.Close()
			f.gz = z.Bytes()
		}
		out["/"+p] = f
		return nil
	})
	if err == nil && out["/index.html"] == nil {
		err = errors.New("this build holds no page: run apps/sol/build.sh")
	}
	return out, err
}

func webType(p string) string {
	switch strings.ToLower(path.Ext(p)) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".woff2":
		return "font/woff2"
	case ".txt":
		return "text/plain; charset=utf-8"
	}
	return cmp.Or(mime.TypeByExtension(path.Ext(p)), "application/octet-stream")
}

func (a *App) page(w http.ResponseWriter, r *http.Request) {
	f := a.files[r.URL.Path]
	if f == nil {
		// Anything that isn't a file is a place in the app.
		if strings.HasPrefix(r.URL.Path, "/assets/") || path.Ext(path.Base(r.URL.Path)) == ".js" || path.Ext(path.Base(r.URL.Path)) == ".css" {
			http.NotFound(w, r)
			return
		}
		f = a.files["/index.html"]
	}
	h := w.Header()
	h.Set("Content-Type", f.typ)
	h.Set("Cache-Control", "no-cache")
	if f.forever {
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	h.Set("ETag", f.tag)
	if r.Header.Get("If-None-Match") == f.tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	body := f.body
	if f.gz != nil && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		h.Set("Vary", "Accept-Encoding")
		body = f.gz
	}
	_, _ = w.Write(body)
}

func (a *App) routes() {
	get := func(p string, f func(r *http.Request) (any, error)) {
		a.mux.HandleFunc(p, func(w http.ResponseWriter, r *http.Request) {
			v, err := f(r)
			answer(w, v, err)
		})
	}
	get("GET /x/state", a.getState)
	get("GET /x/learn/{course}", func(r *http.Request) (any, error) { return a.progress(r.Context(), r.PathValue("course")) })
	get("POST /x/learn/{course}", a.postLearn)
	get("POST /x/do/{action}", a.do)
	get("GET /x/people", a.people)
	get("PUT /x/file", a.putFile)
	get("PUT /x/handin", a.putHandin)
	get("POST /x/plan", a.postPlan)
	get("POST /x/missing", a.postMissing)
	get("POST /x/engine", a.postEngine)
	get("POST /x/older", a.postOlder)
	get("GET /x/drafts/{id}", func(r *http.Request) (any, error) { return a.store.Draft(r.Context(), r.PathValue("id")) })
	get("PUT /x/drafts/{id}", a.putDraft)
	get("POST /x/drafts/{id}/close", func(r *http.Request) (any, error) {
		return m{}, a.store.Checkpoint(context.WithoutCancel(r.Context()), r.PathValue("id"))
	})
	a.mux.HandleFunc("GET /x/drafts/{id}/file", a.getDraftFile)
	a.mux.HandleFunc("GET /x/course/{course}", a.getCourse)
	a.mux.HandleFunc("GET /x/asset/{blob}", a.getAsset)
	a.mux.HandleFunc("GET /x/bytes/{sum}", a.getBytes)
	a.mux.HandleFunc("GET /x/export/{course}", a.getExport)
	a.mux.HandleFunc("GET /x/handin/{course}/{activity}/{n}", a.getHandin)
	a.mux.HandleFunc("GET /x/backup", a.getBackup)
	a.mux.HandleFunc("GET /x/events", a.events)
	a.mux.HandleFunc("/x/", func(w http.ResponseWriter, r *http.Request) {
		answer(w, nil, sol.Errorf("not_found", "no such address"))
	})
	a.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			answer(w, nil, sol.Errorf("not_found", "no such address"))
			return
		}
		a.page(w, r)
	})
}

func answer(w http.ResponseWriter, v any, err error) {
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		err = plainError(err)
		var e *sol.Error
		if !errors.As(err, &e) {
			err = &sol.Error{Code: "internal", Message: err.Error()}
		}
		sol.WriteError(w, err)
		return
	}
	sol.WriteJSON(w, http.StatusOK, v)
}

func readJSON(r *http.Request, v any, limit int64) error {
	b, err := readBody(r, limit)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(b, v); err != nil {
		return sol.Errorf("bad_request", err.Error())
	}
	return nil
}

func readBody(r *http.Request, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err == nil && int64(len(b)) > limit {
		err = sol.Errorf("bad_request", fmt.Sprintf("that is larger than %d MB", limit>>20))
	}
	return b, err
}

// getState is what every screen starts from.
func (a *App) getState(r *http.Request) (any, error) {
	shares, err := a.shares(r.Context())
	if err != nil {
		return nil, err
	}
	rows := a.rows(r.Context(), "")
	for i := range rows {
		for _, s := range shares {
			if s.Direction == "out" && s.Key == rows[i].Key {
				rows[i].Shared++
			}
		}
	}
	me := a.store.Me()
	// Records of courses that are not in the library now.
	orphans := []m{}
	for _, k := range a.store.RecordKeys() {
		if _, err := a.store.Course(k); err != nil {
			var in store.Info
			_ = json.Unmarshal(a.store.Values(k)[store.KeyInfo], &in)
			orphans = append(orphans, m{"key": k, "title": cmp.Or(in.Title, k)})
		}
	}
	return m{"me": m{"name": me.Person.DisplayName(), "device": me.Device.Name}, "version": a.version, "engine": pack.Engine,
		"library": rows, "shares": shares, "drafts": a.draftRows(), "skipped": a.store.Skipped(), "orphans": orphans}, nil
}

func (a *App) people(r *http.Request) (any, error) {
	list, err := a.store.API().People(r.Context())
	if err != nil {
		return nil, err
	}
	out := []m{}
	for _, c := range list {
		out = append(out, m{"id": c.ID, "name": c.DisplayName(), "online": c.Online})
	}
	return out, nil
}

// do runs an action for the page: the same code and the same checks as sol do.
func (a *App) do(r *http.Request) (any, error) {
	name := r.PathValue("action")
	f := a.calls[name]
	if f == nil {
		return nil, sol.Errorf("not_found", "no such action")
	}
	b, err := readBody(r, 8<<20)
	if err != nil {
		return nil, err
	}
	if len(b) == 0 {
		b = []byte("{}")
	}
	if err := a.specs[name].Input.Validate(b); err != nil {
		return nil, err
	}
	return f(context.WithoutCancel(r.Context()), sol.Call{Caller: sol.CallerOf(r), Args: b, DryRun: r.URL.Query().Get("dry") == "1"})
}

func (a *App) getCourse(w http.ResponseWriter, r *http.Request) {
	c, err := a.store.Course(r.PathValue("course"))
	if err != nil {
		answer(w, nil, err)
		return
	}
	l, err := a.open(r.Context(), c.Blob)
	if err != nil {
		answer(w, nil, err)
		return
	}
	tag := `"` + l.hash + "." + pack.Engine + `"`
	h := w.Header()
	h.Set("ETag", tag)
	h.Set("Cache-Control", "private, no-cache")
	h.Set("X-Blob", l.hash)
	if r.Header.Get("If-None-Match") == tag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/json")
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		_, _ = w.Write(l.gz)
		return
	}
	z, err := gzip.NewReader(bytes.NewReader(l.gz))
	if err == nil {
		_, _ = io.Copy(w, z)
	}
}

// inline lists what a package file may be shown as. Everything else is a download: a package is somebody else's
// content on this app's own address, so it must never become a page, a script or a style.
var inline = map[string]string{".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
	".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".flac": "audio/flac", ".mp4": "video/mp4", ".webm": "video/webm", ".vtt": "text/vtt; charset=utf-8", ".pdf": "application/pdf"}

func (a *App) getAsset(w http.ResponseWriter, r *http.Request) {
	// The path is a parameter: Sol passes no address with a # or % in its path on to a paired phone.
	blob, name := "sha256:"+r.PathValue("blob"), r.URL.Query().Get("p")
	if !a.store.Has(blob) {
		answer(w, nil, store.ErrNotFound)
		return
	}
	data, err := a.asset(r.Context(), blob, name)
	if err != nil {
		answer(w, nil, err)
		return
	}
	serveFile(w, r, path.Base(name), data)
}

func serveFile(w http.ResponseWriter, r *http.Request, name string, data []byte) {
	h := w.Header()
	ext := strings.ToLower(path.Ext(name))
	typ := inline[ext]
	dest := r.Header.Get("Sec-Fetch-Dest")
	embedded := dest == "" || dest == "image" || dest == "audio" || dest == "video" || dest == "track" || dest == "empty"
	if typ == "" || !embedded && ext != ".pdf" && !strings.HasPrefix(typ, "image/") || ext == ".svg" && !embedded {
		typ = "application/octet-stream"
		h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	}
	h.Set("Content-Type", typ)
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}

func (a *App) getBytes(w http.ResponseWriter, r *http.Request) {
	b, err := a.store.Kept(r.PathValue("sum"))
	if err != nil {
		answer(w, nil, err)
		return
	}
	if name := r.URL.Query().Get("name"); name != "" {
		download(w, name, "application/octet-stream")
	} else {
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	}
	_, _ = w.Write(b)
}

func download(w http.ResponseWriter, name, typ string) {
	w.Header().Set("Content-Type", typ)
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	w.Header().Set("Cache-Control", "no-store")
}

// getDraftFile gives a draft as one file, also when it has mistakes in it.
func (a *App) getDraftFile(w http.ResponseWriter, r *http.Request) {
	d, err := a.store.Draft(r.Context(), r.PathValue("id"))
	if err != nil {
		answer(w, nil, err)
		return
	}
	files, err := a.draftFiles(d)
	if err != nil {
		answer(w, nil, err)
		return
	}
	b, err := pack.Zip(files)
	if err != nil {
		answer(w, nil, err)
		return
	}
	download(w, fileName(d.Title), "application/zip")
	_, _ = w.Write(b)
}

func (a *App) getExport(w http.ResponseWriter, r *http.Request) {
	c, err := a.store.Course(r.PathValue("course"))
	if err != nil {
		answer(w, nil, err)
		return
	}
	v := c.Version
	if r.URL.Query().Get("previous") == "1" && c.Previous != nil {
		v = *c.Previous
	}
	b, err := a.store.Blob(r.Context(), v.Blob, "")
	if err != nil {
		answer(w, nil, err)
		return
	}
	defer b.Close()
	download(w, exportName(v), "application/zip")
	w.Header().Set("Content-Length", strconv.FormatInt(b.Size(), 10))
	_, _ = io.Copy(w, b)
}

func exportName(v store.Version) string {
	if strings.HasSuffix(strings.ToLower(v.File), ".zip") {
		return v.File
	}
	return fileName(v.Title)
}

func (a *App) getBackup(w http.ResponseWriter, r *http.Request) {
	var out bytes.Buffer
	if err := a.store.Backup(r.Context(), &out, r.URL.Query().Get("course")); err != nil {
		answer(w, nil, err)
		return
	}
	download(w, "theoria-records-"+a.store.Now().Format("2006-01-02")+".zip", "application/zip")
	_, _ = w.Write(out.Bytes())
}

func (a *App) putFile(r *http.Request) (any, error) {
	b, err := readBody(r, pack.MaxArchive)
	if err != nil {
		return nil, err
	}
	h, err := a.store.Keep(b)
	return m{"file": h, "size": len(b)}, err
}

func (a *App) putHandin(r *http.Request) (any, error) {
	r.Body = http.MaxBytesReader(nil, r.Body, maxHandin)
	info, err := a.store.API().PutBlob(r.Context(), r.Body, r.URL.Query().Get("name"))
	if err != nil {
		var big *http.MaxBytesError
		if errors.As(err, &big) {
			return nil, sol.Errorf("bad_request", fmt.Sprintf("that file is larger than %d MB", maxHandin>>20))
		}
		return nil, err
	}
	return info, nil
}

func (a *App) getHandin(w http.ResponseWriter, r *http.Request) {
	h, ok := store.Decode(a.store.Values(r.PathValue("course"))).Handins[r.PathValue("activity")]
	n, err := strconv.Atoi(r.PathValue("n"))
	if !ok || err != nil || n < 0 || n >= len(h.Files) || !sol.ValidHash(h.Files[n].Blob) {
		answer(w, nil, sol.Errorf("not_found", "no such file"))
		return
	}
	b, err := a.store.Blob(r.Context(), h.Files[n].Blob, "")
	if err != nil {
		answer(w, nil, err)
		return
	}
	defer b.Close()
	download(w, h.Files[n].Name, "application/octet-stream")
	_, _ = io.Copy(w, b)
}

func (a *App) postPlan(r *http.Request) (any, error) {
	var in struct{ File, Name string }
	if err := readJSON(r, &in, 1<<16); err != nil {
		return nil, err
	}
	b, err := a.store.Kept(in.File)
	if err != nil {
		return nil, err
	}
	p, _, err := a.plan(r.Context(), b, in.Name)
	return p, err
}

func (a *App) postMissing(r *http.Request) (any, error) {
	var in []string
	if err := readJSON(r, &in, 4<<20); err != nil {
		return nil, err
	}
	return a.store.Missing(in), nil
}

// postEngine opens a package for the studio: either one file, or the files of a folder by hash.
func (a *App) postEngine(r *http.Request) (any, error) {
	var in struct {
		Name    string
		Archive string
		Files   []store.File
	}
	if err := readJSON(r, &in, 8<<20); err != nil {
		return nil, err
	}
	var b []byte
	var err error
	if in.Archive != "" {
		b, err = a.store.Kept(in.Archive)
	} else {
		var files []pack.File
		if files, err = a.draftFiles(&store.Draft{Files: in.Files}); err == nil {
			b, err = pack.Zip(files)
		}
	}
	if err != nil {
		return nil, err
	}
	p, err := pack.Open(r.Context(), b, in.Name)
	if err != nil {
		return nil, err
	}
	sum := store.Sum(b)
	if in.Archive == "" {
		if sum, err = a.store.Keep(b); err != nil {
			return nil, err
		}
	}
	return m{"valid": p.Valid, "diagnostics": p.Problems, "package": json.RawMessage(cmp.Or(string(p.JSON), "null")), "meta": p.Meta, "archive": sum, "size": len(b), "readable": p.Course != nil, "why": p.Why}, nil
}

// postOlder writes a package that was checked before, by its hash, as MCF 1.1.
func (a *App) postOlder(r *http.Request) (any, error) {
	var in struct{ Archive string }
	if err := readJSON(r, &in, 1<<10); err != nil {
		return nil, err
	}
	b, err := a.store.Kept(in.Archive)
	if err != nil {
		return nil, err
	}
	o, err := pack.WriteOlder(r.Context(), b, "draft.mcf.zip")
	if err != nil {
		return nil, err
	}
	return m{"files": o.Changed, "report": o.Report}, nil
}

func (a *App) putDraft(r *http.Request) (any, error) {
	var d store.Draft
	if err := readJSON(r, &d, 32<<20); err != nil {
		return nil, err
	}
	d.ID = r.PathValue("id")
	rev := int64(-1)
	if s := r.URL.Query().Get("revision"); s != "" {
		var err error
		if rev, err = strconv.ParseInt(s, 10, 64); err != nil {
			return nil, sol.Errorf("bad_request", "bad revision")
		}
	}
	saved, err := a.store.SaveDraft(r.Context(), d, rev)
	if err != nil {
		return nil, err
	}
	return m{"revision": saved.Revision, "updated": saved.Updated}, nil
}

// events tells the page what changed. The page then asks for what it shows; the stream carries no data.
func (a *App) events(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	rc := http.NewResponseController(w)
	ch := a.store.Changes(r.Context())
	_, _ = io.WriteString(w, "retry: 1000\nevent: hello\ndata: {\"version\":"+strconv.Quote(a.version)+"}\n\n")
	if rc.Flush() != nil {
		return
	}
	beat := time.NewTicker(25 * time.Second) // so a dead connection is noticed on both ends
	defer beat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-a.ctx.Done():
			return
		case c := <-ch:
			b, _ := json.Marshal(c)
			if _, err := fmt.Fprintf(w, "event: change\ndata: %s\n\n", b); err != nil || rc.Flush() != nil {
				return
			}
		case <-beat.C:
			if _, err := io.WriteString(w, ": still here\n\n"); err != nil || rc.Flush() != nil {
				return
			}
		}
	}
}

// Progress is the learner's record of a course in the reader's own shape (LearnerProgress in packages/package-model),
// with every verdict worked out here.
func (a *App) progress(ctx context.Context, key string) (m, error) {
	v, err := a.view(ctx, key)
	if err != nil {
		return nil, err
	}
	first, last := a.store.Studied(key)
	now := a.store.Now().UTC().Format(time.RFC3339Nano)
	iso := func(ms int64) string {
		if ms == 0 {
			return now
		}
		return time.UnixMilli(ms).UTC().Format(time.RFC3339Nano)
	}
	questions := map[string]m{}
	for k, s := range v.state.Questions {
		questions[k] = m{"response": s.Response, "complete": s.Complete, "correct": s.Correct, "attempted": true, "checked": s.Checked, "earned": s.Earned, "attempts": s.Attempts, "updatedAt": iso(v.records.Answers[k].Changed)}
	}
	handins := map[string]m{}
	for k, h := range v.records.Handins {
		files := []m{}
		for _, f := range h.Files {
			files = append(files, m{"name": f.Name, "size": f.Size, "type": f.Type, "blob": f.Blob})
		}
		handins[k] = m{"text": h.Text, "url": h.URL, "files": files, "submittedAt": iso(h.At)}
	}
	marks, notes, reviews, written := map[string]m{}, map[string]json.RawMessage{}, map[string]m{}, map[string]m{}
	for k, r := range v.records.Reviews {
		row := m{"note": r.Note, "updatedAt": iso(r.At)}
		if r.Levels != nil {
			row["levels"] = r.Levels
		}
		if r.Points != nil {
			row["points"] = *r.Points
		}
		reviews[k] = row
	}
	for k, raw := range v.vals {
		if id, ok := strings.CutPrefix(k, store.KeyBookmark); ok {
			var b store.Bookmark
			if json.Unmarshal(raw, &b) == nil {
				marks[id] = m{"createdAt": iso(b.At), "label": b.Label}
			}
		} else if id, ok := strings.CutPrefix(k, store.KeyNote); ok {
			notes[id] = raw
		} else if id, ok := strings.CutPrefix(k, store.KeyDraft); ok {
			var d store.Written
			if json.Unmarshal(raw, &d) == nil {
				written[id] = m{"text": d.Text, "url": d.URL, "updatedAt": iso(d.At)}
			}
		}
	}
	at := v.place()
	out := m{"schema": 1, "packageId": key, "packageVersion": cmp.Or(v.Version.Version, "0.0.0"), "contentId": key, "revision": 0,
		"questions": questions, "activities": v.state.Activities, "assessments": v.state.Assessments, "lessons": v.state.Lessons,
		"viewedActivities": v.records.Viewed, "questionOrders": m{}, "matchingOrders": m{}, "orderingOrders": m{}, "manualCompletions": v.records.Done,
		"assignmentSubmissions": handins, "assignmentDrafts": written, "startedAt": iso(first), "lastOpenedAt": iso(last), "updatedAt": iso(last),
		"blob": v.hash, "reviews": reviews, "bookmarks": marks, "notes": notes, "percent": v.state.Percent()}
	if at.Lesson != "" {
		out["currentLessonId"], out["currentActivityId"] = at.Lesson, at.Activity
	}
	return out, nil
}

// postLearn stores what the learner did in the page. The page sends only what changed. Verdicts and scores in it are
// ignored: they are worked out here.
func (a *App) postLearn(r *http.Request) (any, error) {
	key := r.PathValue("course")
	var in struct {
		Set    map[string]json.RawMessage `json:"set"`
		Submit string                     `json:"submit"`
	}
	if err := readJSON(r, &in, 32<<20); err != nil {
		return nil, err
	}
	ctx := context.WithoutCancel(r.Context()) // a closed tab must not lose the last answer
	v, err := a.view(ctx, key)
	if err != nil {
		return nil, err
	}
	set := store.Set{store.KeyInfo: v.info()}
	for k, raw := range in.Set {
		val, err := v.accept(k, raw, a.store.Now())
		if err != nil {
			return nil, err
		}
		set[k] = val
		if id, ok := strings.CutPrefix(k, store.KeyHandin); ok && val != nil {
			set[store.KeyDraft+id] = nil // it is handed in now
		}
	}
	if len(set) > 1 {
		if err := a.store.Write(ctx, key, set); err != nil {
			return nil, err
		}
	}
	if in.Submit != "" {
		lesson, activity, _ := strings.Cut(in.Submit, ":")
		if v, err = a.view(ctx, key); err != nil {
			return nil, err
		}
		l, ac, err := v.activity(lesson, activity)
		if err != nil {
			return nil, err
		}
		if ac.Type != "assessment" {
			return nil, sol.Errorf("bad_request", "not an assessment")
		}
		_, missing, err := a.submit(ctx, v, l, ac, false)
		if err != nil {
			return nil, err
		}
		p, err := a.progress(ctx, key)
		if len(missing) > 0 && err == nil {
			p["missing"] = missing
		}
		return p, err
	}
	return a.progress(ctx, key)
}

// accept checks one record from the page and brings it into its stored shape.
func (v *view) accept(k string, raw json.RawMessage, now time.Time) (any, error) {
	bad := func(why string) (any, error) { return nil, sol.Errorf("bad_request", "record "+k+": "+why) }
	null := string(bytes.TrimSpace(raw)) == "null"
	if k == store.KeyPlace {
		var p store.Place
		if json.Unmarshal(raw, &p) != nil || v.course.Lesson(p.Lesson) == nil {
			return bad("no such lesson")
		}
		return p, nil
	}
	cut := strings.IndexByte(k, '/') + 1
	ids := strings.Split(k[cut:], ":")
	var ac *learn.Activity
	if l := v.course.Lesson(ids[0]); l != nil && len(ids) > 1 {
		ac = l.Activity(ids[1])
	}
	switch kind := k[:cut]; kind {
	case store.KeyAnswer:
		if ac == nil || len(ids) != 3 || ac.Question(ids[2]) == nil {
			return bad("no such question")
		}
		if null {
			return nil, nil
		}
		var x struct {
			Response json.RawMessage `json:"r"`
			Check    bool            `json:"check"`
		}
		if json.Unmarshal(raw, &x) != nil || len(x.Response) == 0 {
			return bad("not an answer")
		}
		ans := v.changed(k[cut:], x.Response, now)
		if x.Check && ac.Type != "assessment" { // only submitting checks an assessment
			ans, _ = ans.Check(ac, ac.Question(ids[2]), pack.Evaluate)
		}
		return ans, nil
	case store.KeyDone, store.KeyViewed:
		if ac == nil || len(ids) != 2 && (kind == store.KeyViewed || ac.Question(ids[2]) == nil) {
			return bad("no such activity")
		}
		if null {
			return nil, nil
		}
		return true, nil
	case store.KeyHandin:
		if ac == nil || ac.Type != "assignment" {
			return bad("no such assignment")
		}
		if null {
			return nil, nil
		}
		var h learn.Handin
		if json.Unmarshal(raw, &h) != nil {
			return bad("not something to hand in")
		}
		if _, err := url.Parse(h.URL); err != nil {
			return bad("bad link")
		}
		for _, f := range h.Files {
			if !sol.ValidHash(f.Blob) || f.Name == "" || len(f.Name) > 300 {
				return bad("bad file")
			}
		}
		h.At = now.UnixMilli()
		return h, checkHandin(ac, h)
	}
	at := now.UnixMilli()
	switch kind := k[:cut]; kind {
	case store.KeyDraft:
		if ac == nil || ac.Type != "assignment" {
			return bad("no such assignment")
		}
		var d store.Written
		if json.Unmarshal(raw, &d) != nil {
			return bad("not text")
		}
		if d.Text == "" && d.URL == "" {
			return nil, nil
		}
		d.At = at
		return d, nil
	case store.KeyBookmark:
		if v.course.Lesson(ids[0]) == nil || len(ids) > 2 || len(ids) == 2 && ac == nil {
			return bad("no such place")
		}
		if null {
			return nil, nil
		}
		return store.Bookmark{At: at}, nil
	case store.KeyNote:
		var n store.Note
		if null {
			return nil, nil
		}
		if json.Unmarshal(raw, &n) != nil || v.course.Lesson(n.Lesson) == nil || !noteID.MatchString(ids[0]) || len(ids) != 1 {
			return bad("not a note")
		}
		if n.Quote == "" && strings.TrimSpace(n.Text) == "" {
			return bad("a note needs text or words from the lesson")
		}
		if n.At <= 0 || n.At > at {
			n.At = at
		}
		return n, nil
	case store.KeyReview:
		if ac == nil || len(ids) > 3 {
			return bad("no such work")
		}
		if null {
			return nil, nil
		}
		l, _, rubric, points, err := v.reviewed(ids[0], ids[1], strings.Join(ids[2:], ""))
		if err != nil {
			return nil, err
		}
		var r learn.Review
		if json.Unmarshal(raw, &r) != nil {
			return bad("not a review")
		}
		r.At = at
		return v.checkReview(l, rubric, points, r)
	}
	return bad("unknown kind")
}

var noteID = regexp.MustCompile(`^[0-9a-z-]{4,40}$`)
