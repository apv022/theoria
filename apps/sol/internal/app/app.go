// Package app is Theoria as a Sol app: the page and what it asks for, and every action.
package app

import (
	"context"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/apv022/sol/sdk/go/sol"

	"github.com/apv022/theoria/apps/sol/internal/store"
)

// App serves the page and the actions.
type App struct {
	ctx     context.Context
	store   *store.Store
	version string
	files   map[string]*static
	courses courses
	assets  assets
	actions *sol.Actions
	calls   map[string]sol.ActionFunc
	specs   map[string]sol.ActionSpec
	mux     *http.ServeMux
}

// New opens the app's data. web is the built page, dir the app's own folder on this device.
func New(ctx context.Context, api sol.API, m *sol.Manifest, web fs.FS, dir string) (*App, error) {
	st, err := store.Open(ctx, api, dir)
	if err != nil {
		return nil, err
	}
	a := &App{ctx: ctx, store: st, version: m.Version, actions: sol.NewActions(m), calls: map[string]sol.ActionFunc{}, specs: map[string]sol.ActionSpec{}, mux: http.NewServeMux()}
	a.courses = courses{open: map[string]*slot{}, dir: filepath.Join(dir, "cache")}
	a.assets.index = map[string]*index{}
	if err := os.MkdirAll(a.courses.dir, 0o700); err != nil {
		return nil, err
	}
	a.sweep()
	if a.files, err = load(web); err != nil {
		return nil, err
	}
	for _, s := range m.Actions {
		a.specs[s.Name] = s
	}
	a.handleActions()
	a.routes()
	return a, nil
}

// Missing lists actions the manifest names and nothing handles.
func (a *App) Missing() []string { return a.actions.Missing() }

// Store gives access to the state, for tests.
func (a *App) Store() *store.Store { return a.store }

// ServeHTTP lets in the owner's own devices and agents. The page and the records are the owner's: sharing a course gives
// a contact a feed to read, not this program.
func (a *App) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	who := sol.CallerOf(r)
	if !who.Self || who.Person != "" && who.Person != a.store.Me().Person.ID {
		sol.WriteError(w, sol.Errorf("forbidden", "this is somebody's own Theoria; install Theoria in your Sol to see what they share with you"))
		return
	}
	if strings.HasPrefix(r.URL.Path, "/_sol/actions/") {
		a.actions.ServeHTTP(w, r)
		return
	}
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	if who.IsAgent() || who.App != "" {
		sol.WriteError(w, sol.Errorf("forbidden", "the page is for people; use sol do theoria"))
		return
	}
	if strings.HasPrefix(r.URL.Path, "/x/") {
		if s := r.Header.Get("Sec-Fetch-Site"); s != "" && s != "same-origin" {
			sol.WriteError(w, sol.Errorf("forbidden", "not from here"))
			return
		}
		// Another site can't set this header without asking first, and nobody answers yes.
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("X-Theoria") != "1" {
			sol.WriteError(w, sol.Errorf("forbidden", "not from here"))
			return
		}
	}
	a.mux.ServeHTTP(w, r)
}

// readPath is where a lesson opens in the page.
func readPath(course, lesson, activity string) string {
	p := "/read/" + url.PathEscape(course)
	if lesson != "" {
		p += "/" + url.PathEscape(lesson)
	}
	if activity != "" {
		p += "#" + url.PathEscape(activity)
	}
	return p
}
