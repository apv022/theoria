package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/apv022/sol/sdk/go/crdt"
	"github.com/apv022/sol/sdk/go/sol"
	"github.com/apv022/sol/sdk/go/sol/memsol"
	"github.com/apv022/theoria/apps/sol/internal/learn"
)

func open(t *testing.T, api sol.API) *Store {
	t.Helper()
	ctx, stop := context.WithCancel(context.Background())
	t.Cleanup(stop)
	s, err := Open(ctx, api, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("never happened: " + what)
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func code(err error) string {
	var e *sol.Error
	if errors.As(err, &e) {
		return e.Code
	}
	return fmt.Sprint(err)
}

var ctx = context.Background()

func meta(v string) Meta { return Meta{ID: "course", Title: "A course", Kind: "course", Version: v} }

func TestLibraryUpdateRollbackRemove(t *testing.T) {
	n := memsol.New()
	ann := n.AddPerson("Ann")
	s := open(t, ann.Client(App))
	hash := map[string]string{}
	for _, v := range []string{"1", "2", "3"} {
		c, err := s.Put(ctx, "course", []byte("zip "+v), meta(v), "import", "")
		must(t, err)
		if c.Version.Version != v {
			t.Fatalf("current is %s, want %s", c.Version.Version, v)
		}
		hash[v] = c.Blob
	}
	c, _ := s.Course("course")
	if c.Previous == nil || c.Previous.Version != "2" {
		t.Fatalf("previous: %+v", c.Previous)
	}
	if n.HasBlob(ann.ID, hash["1"]) {
		t.Error("the version before the previous one is still stored")
	}
	c, err := s.Rollback(ctx, "course")
	must(t, err)
	if c.Version.Version != "2" || c.Previous.Version != "3" {
		t.Fatalf("after rollback: %s, previous %s", c.Version.Version, c.Previous.Version)
	}
	// The same file again changes nothing; version 1 can come back.
	c, err = s.Put(ctx, "course", []byte("zip 1"), meta("1"), "import", "")
	must(t, err)
	if c.Version.Version != "1" || c.Previous.Version != "2" || !n.HasBlob(ann.ID, c.Blob) {
		t.Fatalf("after going back to 1: %+v", c)
	}
	if n.HasBlob(ann.ID, hash["3"]) {
		t.Error("version 3 is still stored")
	}
	if _, err := s.Put(ctx, "other", []byte("zip 1"), meta("1"), "import", ""); code(err) != "conflict" {
		t.Errorf("the same file under two names: %v", err)
	}
	must(t, s.Remove(ctx, "course"))
	if len(s.Library()) != 0 || n.HasBlob(ann.ID, c.Blob) {
		t.Error("removing left something behind")
	}
	if err := s.Remove(ctx, "course"); code(err) != "not_found" {
		t.Errorf("removing twice: %v", err)
	}
	// A second start reads the same state.
	c, err = s.Put(ctx, "course", []byte("zip 9"), meta("9"), "import", "")
	must(t, err)
	again := open(t, ann.Client(App))
	if got, _ := again.Course("course"); !reflect.DeepEqual(got, c) {
		t.Errorf("after a restart: %+v, want %+v", got, c)
	}
}

func TestDevicesStayInStep(t *testing.T) {
	n := memsol.New()
	ann := n.AddPerson("Ann")
	laptop := ann.AddDevice("laptop", false)
	a, b := open(t, ann.Client(App)), open(t, laptop.Client(App))
	_, err := a.Put(ctx, "course", []byte("zip"), meta("1"), "import", "")
	must(t, err)
	until(t, "the course on the other device", func() bool { return len(b.Library()) == 1 })
	must(t, a.Write(ctx, "course", Set{KeyAnswer + "l:a:q": learn.Answer{Response: json.RawMessage(`"x"`)}}))
	until(t, "the answer on the other device", func() bool { return len(b.Values("course")) == 1 })
	must(t, b.Write(ctx, "course", Set{KeyAnswer + "l:a:q": learn.Answer{Response: json.RawMessage(`"y"`), Checked: true}}))
	until(t, "the newer answer", func() bool { return string(Decode(a.Values("course")).Answers["l:a:q"].Response) == `"y"` })
}

// Whatever order the entries of several devices arrive in, and however often, the state is the same.
func TestMergeOrder(t *testing.T) {
	r := rand.New(rand.NewSource(7))
	hash := func(i int) string { return "sha256:" + strings.Repeat(fmt.Sprint(i), 64) }
	me := "person"
	fresh := func() *Store {
		return &Store{who: sol.WhoAmI{Person: sol.PersonInfo{ID: me}, Device: sol.Device{ID: "d0"}}, clock: crdt.NewClock("d0"), pos: map[string]uint64{},
			items: map[string]*item{}, records: map[string]*course{}, offers: map[string]map[string]*offer{}, received: map[string]map[string]*offer{},
			drafts: map[string]*checkpoint{}, let: map[string]crdt.Stamp{}, subs: map[chan Change]bool{}}
	}
	view := func(s *Store) string {
		b, _ := json.Marshal([]any{s.Library(), s.Values("a"), s.Values("b"), s.heads(), s.skipped})
		return string(b)
	}
	for round := range 60 {
		var es []sol.Entry
		for i := range 40 {
			b := body{Stamp: [2]uint64{uint64(1000 + r.Intn(30)), uint64(r.Intn(2))}, Key: string(rune('a' + r.Intn(2)))}
			feed := feedLibrary
			m := meta(fmt.Sprint(i))
			switch r.Intn(9) {
			case 0, 1:
				b.Type, b.Blob, b.Meta, b.Release = "put", hash(r.Intn(4)), &m, []string{hash(r.Intn(4))}
			case 2:
				b.Type, b.Blob = "use", hash(r.Intn(4))
			case 3:
				b.Type, b.Release = "remove", []string{hash(r.Intn(4)), hash(r.Intn(4))}
			case 4, 5:
				feed, b.Type = feedLearning, "set"
				b.Set = map[string]json.RawMessage{KeyAnswer + fmt.Sprint(r.Intn(3)): json.RawMessage(fmt.Sprint(i)), KeyNote + "n": json.RawMessage([]string{"1", "null"}[r.Intn(2)])}
			case 6:
				feed, b.Type = feedLearning, []string{"reset", "restart"}[r.Intn(2)]
			default:
				feed, b.Type, b.Blob, b.Meta, b.Release = feedDrafts, "draft", hash(r.Intn(4)), &m, []string{hash(r.Intn(4))}
			}
			raw, _ := json.Marshal(b)
			// Two writes never share a stamp and a device.
			es = append(es, sol.Entry{Feed: sol.Address(me, App, feed), Device: fmt.Sprintf("d%d", i), Body: raw})
		}
		want := fresh()
		for _, e := range es {
			want.take(e)
		}
		for range 4 {
			got := fresh()
			r.Shuffle(len(es), func(i, j int) { es[i], es[j] = es[j], es[i] })
			for _, e := range append(append([]sol.Entry(nil), es...), es[:10]...) {
				got.take(e)
			}
			if a, b := view(got), view(want); a != b {
				t.Fatalf("round %d:\n%s\n%s", round, a, b)
			}
		}
	}
}

func TestCorruptEntriesAreSkipped(t *testing.T) {
	n := memsol.New()
	ann := n.AddPerson("Ann")
	api := ann.Client(App)
	for _, b := range []any{"text", 7, map[string]any{}, map[string]any{"t": "put", "k": "x", "s": []int{1, 0}, "blob": "nope"},
		map[string]any{"t": "put", "k": "x", "s": []uint64{1 << 62, 0}, "blob": "sha256:" + strings.Repeat("a", 64), "meta": meta("1")},
		map[string]any{"t": "tomorrow", "k": "x", "s": []int{5, 0}}} {
		_, err := api.Append(ctx, feedLibrary, b)
		must(t, err)
	}
	_, err := api.Append(ctx, feedLearning, map[string]any{"t": "set", "k": "course", "s": []int{5, 0}, "o": map[string]any{KeyAnswer + "l:a:q": 5, KeyDone + "l:a": true}})
	must(t, err)
	s := open(t, api)
	if s.Skipped() != 6 || len(s.Library()) != 0 {
		t.Errorf("skipped %d, library %v", s.Skipped(), s.Library())
	}
	r := Decode(s.Values("course"))
	if len(r.Answers) != 0 || !r.Done["l:a"] {
		t.Errorf("records: %+v", r)
	}
	_, err = s.Put(ctx, "course", []byte("zip"), meta("1"), "import", "")
	must(t, err)
}

func TestHandinsAreReleased(t *testing.T) {
	n := memsol.New()
	ann := n.AddPerson("Ann")
	s := open(t, ann.Client(App))
	up := func(x string) string {
		b, err := s.api.PutBlob(ctx, strings.NewReader(x), "")
		must(t, err)
		return b.Hash
	}
	one, two := up("one"), up("two")
	hand := func(h ...string) learn.Handin {
		var v learn.Handin
		for _, x := range h {
			v.Files = append(v.Files, learn.File{Name: "f", Blob: x})
		}
		return v
	}
	must(t, s.Write(ctx, "a", Set{KeyHandin + "l:x": hand(one, two)}))
	must(t, s.Write(ctx, "b", Set{KeyHandin + "l:x": hand(two)}))
	must(t, s.Write(ctx, "a", Set{KeyHandin + "l:x": hand()}))
	if n.HasBlob(ann.ID, one) || !n.HasBlob(ann.ID, two) {
		t.Error("only the file nothing needs should be gone")
	}
	must(t, s.Reset(ctx, "b", false))
	if n.HasBlob(ann.ID, two) {
		t.Error("a restart left the file")
	}
}

func TestResetAndRestart(t *testing.T) {
	n := memsol.New()
	s := open(t, n.AddPerson("Ann").Client(App))
	full := Set{KeyAnswer + "l:a:q": learn.Answer{Response: json.RawMessage("1")}, KeyBookmark + "l": Bookmark{At: 1}, KeyNote + "x": Note{Lesson: "l", Text: "hm"}}
	must(t, s.Write(ctx, "c", full))
	must(t, s.Reset(ctx, "c", false))
	if v := s.Values("c"); len(v) != 2 || v[KeyAnswer+"l:a:q"] != nil {
		t.Errorf("after a restart: %v", v)
	}
	must(t, s.Write(ctx, "c", full))
	must(t, s.Reset(ctx, "c", true))
	if v := s.Values("c"); len(v) != 0 || len(s.RecordKeys()) != 0 {
		t.Errorf("after a reset: %v", v)
	}
	if err := s.Write(ctx, "c", Set{KeyNote + "y": strings.Repeat("x", MaxValue)}); code(err) != "bad_request" {
		t.Errorf("a note too long to keep: %v", err)
	}
	big := Set{}
	for i := range 5 {
		big[KeyNote+fmt.Sprint(i)] = strings.Repeat("x", MaxValue-100)
	}
	must(t, s.Write(ctx, "c", big))
	if len(s.Values("c")) != 5 {
		t.Error("a write larger than one entry lost something")
	}
	before, _ := s.api.Feeds(ctx, "")
	must(t, s.Write(ctx, "c", big))
	after, _ := s.api.Feeds(ctx, "")
	if !reflect.DeepEqual(before, after) {
		t.Error("writing the same again added entries")
	}
}

func TestSharing(t *testing.T) {
	n := memsol.New()
	ann, ben, cam := n.AddPerson("Ann"), n.AddPerson("Ben"), n.AddPerson("Cam")
	n.Pair(ann, ben)
	n.Pair(ann, cam)
	a, b, c := open(t, ann.Client(App)), open(t, ben.Client(App)), open(t, cam.Client(App))
	_, err := a.Put(ctx, "one", []byte("zip one"), Meta{ID: "one", Title: "One", Version: "1"}, "import", "")
	must(t, err)
	_, err = a.Put(ctx, "two", []byte("zip two"), Meta{ID: "two", Title: "Two", Version: "1"}, "import", "")
	must(t, err)
	must(t, a.Write(ctx, "one", Set{KeyDone + "l:a": true}))
	must(t, a.Share(ctx, "one", []string{ben.ID}))
	must(t, a.Share(ctx, "two", []string{cam.ID}))
	got := func(s *Store) []Offer { o, err := s.Received(ctx); must(t, err); return o }
	until(t, "Ben sees it", func() bool { return len(got(b)) == 1 })
	until(t, "Cam sees it", func() bool { return len(got(c)) == 1 })
	o := got(b)[0]
	if o.Title != "One" || o.Name != "Ann" || o.State != "new" || got(c)[0].Title != "Two" {
		t.Errorf("Ben: %+v, Cam: %+v", o, got(c)[0])
	}
	// Only what was shared can be read: not the other course, not what Ann did.
	if x, err := b.ReadBlob(ctx, o.Blob, ann.ID, 100); err != nil || string(x) != "zip one" {
		t.Errorf("Ben reads the course: %q %v", x, err)
	}
	if _, err := b.ReadBlob(ctx, got(c)[0].Blob, ann.ID, 100); err == nil {
		t.Error("Ben can read what Cam was given")
	}
	for _, f := range []string{feedLibrary, feedLearning, feedShared + cam.ID} {
		if _, err := ben.Client(App).Read(ctx, sol.Address(ann.ID, App, f), 1, 10); err == nil {
			t.Errorf("Ben can read Ann's %s", f)
		}
	}
	_, err = b.Put(ctx, "one", []byte("zip one"), o.Meta, "share", ann.ID)
	must(t, err)
	if got(b)[0].State != "have" {
		t.Error("Ben has it now")
	}
	_, err = a.Put(ctx, "one", []byte("zip one b"), Meta{ID: "one", Title: "One", Version: "2"}, "import", "")
	must(t, err)
	if got(b)[0].Version != "1" {
		t.Error("an update was shared without asking")
	}
	must(t, a.Share(ctx, "one", []string{ben.ID}))
	until(t, "the update", func() bool { o := got(b); return len(o) == 1 && o[0].Version == "2" && o[0].State == "update" })
	from, err := a.Unshare(ctx, "one", nil)
	must(t, err)
	if len(from) != 1 || from[0] != ben.ID {
		t.Errorf("unshared from %v", from)
	}
	until(t, "Ben no longer sees it", func() bool { return len(got(b)) == 0 })
	if len(b.Library()) != 1 {
		t.Error("Ben lost the copy he took")
	}
	must(t, a.Share(ctx, "one", []string{ben.ID}))
	until(t, "sharing again", func() bool { return len(got(b)) == 1 })
	if err := a.Share(ctx, "one", []string{"nobody"}); code(err) != "bad_request" {
		t.Errorf("sharing with a stranger: %v", err)
	}
	if p, err := a.Person(ctx, "ben"); err != nil || p.ID != ben.ID {
		t.Errorf("finding Ben by name: %v", err)
	}
}

func TestDraftsAcrossDevices(t *testing.T) {
	n := memsol.New()
	ann := n.AddPerson("Ann")
	laptop := ann.AddDevice("laptop", false)
	a, b := open(t, ann.Client(App)), open(t, laptop.Client(App))
	save := func(s *Store, id, title, text string, rev int64) *Draft {
		t.Helper()
		sum, err := s.Keep([]byte(text))
		must(t, err)
		d, err := s.SaveDraft(ctx, Draft{ID: id, Title: title, Kind: "course", Doc: json.RawMessage(`{"x":1}`), Files: []File{{Path: "manifest.yaml", SHA256: sum, Size: int64(len(text))}}}, rev)
		must(t, err)
		return d
	}
	text := func(s *Store, id string) string {
		t.Helper()
		d, err := s.Draft(ctx, id)
		must(t, err)
		b, err := s.Kept(d.Files[0].SHA256)
		must(t, err)
		return string(b)
	}
	d := save(a, "d1", "Draft", "v1", -1)
	if _, err := a.SaveDraft(ctx, Draft{ID: "d1", Files: d.Files}, 99); code(err) != "conflict" {
		t.Errorf("saving over a newer revision: %v", err)
	}
	if len(b.Drafts()) != 0 {
		t.Error("it is on the other device before a checkpoint")
	}
	must(t, a.Checkpoint(ctx, "d1"))
	until(t, "the draft on the other device", func() bool { return len(b.Drafts()) == 1 })
	if text(b, "d1") != "v1" {
		t.Error("wrong contents")
	}
	first := a.heads()["d1"]
	save(b, "d1", "Draft", "v2", -1)
	must(t, b.Checkpoint(ctx, "d1"))
	until(t, "the change back on the first", func() bool { return a.heads()["d1"] != first })
	if text(a, "d1") != "v2" || n.HasBlob(ann.ID, first) {
		t.Error("the first device should follow, and the old checkpoint should be gone")
	}
	// Both change it at once.
	save(a, "d1", "Draft A", "from a", -1)
	save(b, "d1", "Draft B", "from b", -1)
	must(t, a.Checkpoint(ctx, "d1"))
	must(t, b.Checkpoint(ctx, "d1"))
	for _, s := range []*Store{a, b} {
		until(t, "both sides listed", func() bool { return len(s.Drafts()) == 2 })
		var all []string
		for _, d := range s.Drafts() {
			all = append(all, fmt.Sprint(text(s, d.ID), d.Copy))
		}
		if !strings.Contains(fmt.Sprint(all), "from atrue") || !strings.Contains(fmt.Sprint(all), "from bfalse") {
			t.Errorf("sides: %v", all)
		}
	}
	for _, d := range a.Drafts() {
		must(t, a.DeleteDraft(ctx, d.ID))
	}
	until(t, "both gone everywhere", func() bool { return len(b.Drafts()) == 0 && len(a.Drafts()) == 0 })
}

func TestDraftSurvivesACrash(t *testing.T) {
	n := memsol.New()
	ann := n.AddPerson("Ann")
	dir := t.TempDir()
	c1, stop := context.WithCancel(ctx)
	s, err := Open(c1, ann.Client(App), dir)
	must(t, err)
	sum, _ := s.Keep([]byte("text"))
	_, err = s.SaveDraft(ctx, Draft{ID: "d", Title: "T", Files: []File{{Path: "a", SHA256: sum}}}, -1)
	must(t, err)
	stop()
	must(t, os.WriteFile(filepath.Join(dir, "drafts", "bad.json"), []byte("{"), 0o600))
	s, err = Open(ctx, ann.Client(App), dir)
	must(t, err)
	if d := s.Drafts(); len(d) != 1 || !d[0].Dirty {
		t.Fatalf("drafts after a crash: %+v", d)
	}
	s.draftMu.Lock()
	if s.timers["d"] == nil {
		t.Error("no checkpoint planned")
	}
	s.draftMu.Unlock()
}

func TestBackup(t *testing.T) {
	n := memsol.New()
	ann, ben := n.AddPerson("Ann"), n.AddPerson("Ben")
	a, b := open(t, ann.Client(App)), open(t, ben.Client(App))
	blob, err := a.api.PutBlob(ctx, strings.NewReader("my essay"), "")
	must(t, err)
	must(t, a.Write(ctx, "c", Set{KeyInfo: Info{ID: "c", Title: "C"}, KeyDone + "l:a": true, KeyHandin + "l:b": learn.Handin{Files: []learn.File{{Name: "e.txt", Blob: blob.Hash}}}}))
	var z bytes.Buffer
	must(t, a.Backup(ctx, &z, ""))
	r, err := b.Restore(ctx, z.Bytes(), true)
	must(t, err)
	if r != (Restored{Courses: 1, Records: 3, Files: 1}) || len(b.Values("c")) != 0 {
		t.Errorf("a dry run: %+v", r)
	}
	r, err = b.Restore(ctx, z.Bytes(), false)
	must(t, err)
	if r.Records != 3 || !reflect.DeepEqual(a.Values("c"), b.Values("c")) {
		t.Errorf("restored: %+v", r)
	}
	if x, err := b.ReadBlob(ctx, blob.Hash, "", 100); err != nil || string(x) != "my essay" {
		t.Errorf("the file: %q %v", x, err)
	}
	if r, err = b.Restore(ctx, z.Bytes(), false); err != nil || r.Records != 0 {
		t.Errorf("twice: %+v %v", r, err)
	}
	// Newer work stays; work that was reset comes back.
	time.Sleep(2 * time.Millisecond)
	must(t, a.Write(ctx, "c", Set{KeyHandin + "l:b": learn.Handin{Text: "newer"}}))
	if r, err = a.Restore(ctx, z.Bytes(), false); err != nil || r.Kept != 1 || r.Records != 0 {
		t.Errorf("over newer work: %+v %v", r, err)
	}
	must(t, a.Reset(ctx, "c", true))
	if r, err = a.Restore(ctx, z.Bytes(), false); err != nil || r.Records != 3 || !n.HasBlob(ann.ID, blob.Hash) {
		t.Errorf("after a reset: %+v %v", r, err)
	}
	for _, x := range [][]byte{nil, []byte("no"), z.Bytes()[:40]} {
		if _, err := a.Restore(ctx, x, false); code(err) != "bad_request" {
			t.Errorf("not a backup: %v", err)
		}
	}
}
