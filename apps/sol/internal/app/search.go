package app

import (
	"context"
	"regexp"
	"sort"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"github.com/apv022/theoria/apps/sol/internal/learn"
)

// Hit is one search result.
type Hit struct {
	Course      string `json:"course"`
	CourseTitle string `json:"course_title"`
	Lesson      string `json:"lesson,omitempty"`
	Title       string `json:"title"`
	Activity    string `json:"activity,omitempty"`
	Text        string `json:"text,omitempty"` // the words around the first match
	Path        string `json:"path"`
}

// passage is one searchable piece of a lesson. folded has exactly one byte sequence per rune of text, see fold.
type passage struct {
	lesson   *learn.Lesson
	activity string
	text     []rune
	folded   []rune
}

var (
	reFence = regexp.MustCompile("(?m)^\\s*(```+|~~~+).*$")
	reLink  = regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`)
	reMedia = regexp.MustCompile(`@\[(audio|video)\]\([^)]*\)`)
	reHTML  = regexp.MustCompile(`<[^>\n]{1,200}>`)
	reMark  = regexp.MustCompile("(?m)^\\s{0,3}(#{1,6}|>|[-*+]|\\d+\\.)\\s+|[*_`|]{1,3}|:?-{3,}:?")
	reSpace = regexp.MustCompile(`\s+`)
)

// plain turns Markdown into words. It only has to be good enough to search and to show a line of.
func plain(s string) string {
	s = reFence.ReplaceAllString(s, " ")
	s = reMedia.ReplaceAllString(s, " ")
	s = reLink.ReplaceAllString(s, "$1")
	s = reHTML.ReplaceAllString(s, " ")
	s = reMark.ReplaceAllString(s, " ")
	return strings.TrimSpace(reSpace.ReplaceAllString(s, " "))
}

// fold maps a text rune by rune to lower case without accents, so positions in both agree.
func fold(rs []rune) []rune {
	out := make([]rune, len(rs))
	for i, r := range rs {
		if r > 127 {
			if d := norm.NFD.String(string(r)); d != "" {
				r = []rune(d)[0]
			}
		}
		out[i] = unicode.ToLower(r)
	}
	return out
}

func passagesOf(c *learn.Course) []passage {
	var out []passage
	for _, l := range c.Lessons() {
		add := func(activity string, parts ...string) {
			if t := plain(strings.Join(parts, "\n")); t != "" {
				rs := []rune(norm.NFC.String(t))
				out = append(out, passage{l, activity, rs, fold(rs)})
			}
		}
		add("", l.Title, l.Description)
		for _, a := range l.Activities {
			parts := []string{a.Title, a.Content}
			for _, b := range a.Blocks {
				switch f, s := b.Read(); {
				case f != nil:
					parts = append(parts, f.Title, f.Description, f.Caption, f.Fallback.Text)
					for _, v := range f.Views {
						parts = append(parts, v.Title, v.Description)
					}
				case s != nil:
					parts = append(parts, s.Title, s.Introduction, s.Conclusion)
					for _, step := range s.Steps {
						parts = append(parts, step.Title, step.Content)
						if step.Check != nil {
							parts = append(parts, step.Check.Prompt)
						}
					}
				}
			}
			for _, q := range a.Questions {
				parts = append(parts, q.Prompt)
				for _, set := range [][]learn.Item{q.Options, q.Premises, q.Responses, q.Items} {
					for _, it := range set {
						parts = append(parts, it.Text)
					}
				}
			}
			add(a.ID, parts...)
		}
	}
	return out
}

func find(hay, needle []rune) int {
	if len(needle) == 0 || len(needle) > len(hay) {
		return -1
	}
outer:
	for i := 0; i+len(needle) <= len(hay); i++ {
		for j, r := range needle {
			if hay[i+j] != r {
				continue outer
			}
		}
		return i
	}
	return -1
}

// match looks a query up in one course. Every word has to occur somewhere in the same lesson.
func match(key, title string, passages []passage, words [][]rune) (hits []Hit, scores []int) {
	type best struct {
		hit   Hit
		score int
		seen  map[int]bool
	}
	by := map[*learn.Lesson]*best{}
	var order []*learn.Lesson
	for _, p := range passages {
		b := by[p.lesson]
		if b == nil {
			b = &best{seen: map[int]bool{}, hit: Hit{Course: key, CourseTitle: title, Lesson: p.lesson.ID, Title: p.lesson.Title}}
			by[p.lesson] = b
			order = append(order, p.lesson)
		}
		here, at := 0, -1
		for i, w := range words {
			if x := find(p.folded, w); x >= 0 {
				b.seen[i] = true
				here++
				if at < 0 || x < at {
					at = x
				}
			}
		}
		if here == 0 {
			continue
		}
		score := here
		if p.activity == "" {
			score += 10 // the title or description
		}
		if score > b.score {
			b.score, b.hit.Activity, b.hit.Text = score, p.activity, around(p.text, at)
		}
	}
	for _, l := range order {
		if b := by[l]; len(b.seen) == len(words) {
			b.hit.Path = readPath(key, l.ID, b.hit.Activity)
			hits, scores = append(hits, b.hit), append(scores, b.score)
		}
	}
	return
}

func around(text []rune, at int) string {
	from, to := max(at-60, 0), min(at+140, len(text))
	for from > 0 && from < at && !unicode.IsSpace(text[from-1]) {
		from++
	}
	for to < len(text) && to > at+20 && !unicode.IsSpace(text[to]) {
		to--
	}
	s := strings.TrimSpace(string(text[from:to]))
	if from > 0 {
		s = "…" + s
	}
	if to < len(text) {
		s += "…"
	}
	return s
}

// Search finds lessons by their title and text, best first.
func (a *App) Search(ctx context.Context, query, key string, limit int) ([]Hit, error) {
	var words [][]rune
	for _, w := range strings.Fields(query) {
		words = append(words, fold([]rune(norm.NFC.String(w))))
	}
	out := []Hit{}
	if len(words) == 0 {
		return out, nil
	}
	if len(words) > 12 {
		words = words[:12]
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	courses := a.store.Library()
	if key != "" {
		c, err := a.store.Course(key)
		if err != nil {
			return nil, err
		}
		courses = courses[:0]
		courses = append(courses, c)
	}
	var scores []int
	for _, c := range courses {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		l, err := a.open(ctx, c.Blob)
		if err != nil {
			continue // the library shows what is wrong with it
		}
		h, s := match(c.Key, c.Title, l.passages(), words)
		out, scores = append(out, h...), append(scores, s...)
	}
	idx := make([]int, len(out))
	for i := range idx {
		idx[i] = i
	}
	sort.SliceStable(idx, func(i, j int) bool { return scores[idx[i]] > scores[idx[j]] })
	sorted := make([]Hit, 0, min(limit, len(out)))
	for _, i := range idx {
		if len(sorted) == limit {
			break
		}
		sorted = append(sorted, out[i])
	}
	return sorted, nil
}
