package learn

import (
	"encoding/json"
	"math"
	"strings"
	"time"
	"unicode/utf16"
)

// Answer is a stored answer. Verdicts are never stored: they follow from the answer and the course, so a corrected
// answer key in a new version of a course corrects old answers too.
type Answer struct {
	Response json.RawMessage `json:"r"`
	// Checked is set while the learner has seen the verdict on this very answer; Attempts counts how often they asked.
	Checked  bool `json:"c,omitempty"`
	Attempts int  `json:"n,omitempty"`
	// Done is set once an answer was good enough. Trying something else afterwards doesn't undo it.
	Done bool `json:"d,omitempty"`
	// Changed is when the answer last changed, in unix ms. A review of an older answer no longer counts.
	Changed int64 `json:"t,omitempty"`
}

// Check judges an answer the learner asked about and counts the attempt.
func (x Answer) Check(a *Activity, q *Question, eval Evaluate) (Answer, Verdict) {
	v := eval(q, x.Response)
	if !v.Complete && !answered(q, x.Response, eval) {
		return x, v
	}
	x.Checked = true
	x.Attempts++
	x.Done = x.Done || q.enough(a, v)
	return x, v
}

// enough reports whether a verdict completes the question: practice wants the right answer, other work any answer.
func (q *Question) enough(a *Activity, v Verdict) bool {
	if a.Type == "practice" && q.Scored() {
		return v.Correct != nil && *v.Correct
	}
	return v.Complete
}

// Assessment is a submitted assessment: what was earned automatically, out of what, at that moment.
type Assessment struct {
	Earned   float64 `json:"e"`
	Possible float64 `json:"p"`
	Attempts int     `json:"n"`
	At       int64   `json:"at"`
}

// File is a file handed in with an assignment. The bytes are a Sol blob.
type File struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Type string `json:"type,omitempty"`
	Blob string `json:"blob,omitempty"`
}

// Handin is what was handed in for an assignment.
type Handin struct {
	Text  string `json:"text,omitempty"`
	URL   string `json:"url,omitempty"`
	Files []File `json:"files,omitempty"`
	At    int64  `json:"at"`
}

// Review is the learner's own judgement of an answer or an assignment, by its rubric or in points.
type Review struct {
	Levels map[string]string `json:"levels,omitempty"` // criterion id to level id
	Points *float64          `json:"points,omitempty"` // for an answer without a rubric
	Note   string            `json:"note,omitempty"`
	At     int64             `json:"at"`
}

// Records is everything stored about one learner and one course that completion depends on. Keys are
// "lesson:activity" and "lesson:activity:question".
type Records struct {
	Answers     map[string]Answer
	Assessments map[string]Assessment
	Handins     map[string]Handin
	Done        map[string]bool // marked complete by hand
	Viewed      map[string]bool
	Reviews     map[string]Review
}

// NewRecords returns empty records.
func NewRecords() *Records {
	return &Records{Answers: map[string]Answer{}, Assessments: map[string]Assessment{}, Handins: map[string]Handin{},
		Done: map[string]bool{}, Viewed: map[string]bool{}, Reviews: map[string]Review{}}
}

// Verdict is what checking an answer says.
type Verdict struct {
	Complete bool     `json:"complete"`
	Correct  *bool    `json:"correct"`
	Earned   *float64 `json:"earned"`
	Feedback []string `json:"feedback,omitempty"`
	// Invalid means that the answer can't be read at all.
	Invalid bool `json:"-"`
}

// Evaluate judges one answer by the format's rules (mcf-go).
type Evaluate func(question *Question, response json.RawMessage) Verdict

// Key joins ids the way records are keyed.
func Key(ids ...string) string { return strings.Join(ids, ":") }

// hash and shuffle are the reader's own (packages/reader/src/progress.ts), so the program and the page pick the
// same questions out of a pool.
func hash(s string) uint32 {
	h := uint32(2166136261)
	for _, r := range s {
		c := uint32(r)
		if r > 0xffff {
			hi, _ := utf16.EncodeRune(r)
			c = uint32(hi)
		}
		h ^= c
		h *= 16777619
	}
	return h
}

func shuffle(ids []string, seed string, forbidden []string) []string {
	out := append([]string(nil), ids...)
	state := int32(hash(seed))
	if state == 0 {
		state = 1
	}
	random := func() float64 {
		state ^= state << 13
		state ^= int32(uint32(state) >> 17)
		state ^= state << 5
		return float64(uint32(state)) / 4294967296
	}
	for i := len(out) - 1; i > 0; i-- {
		j := int(math.Floor(random() * float64(i+1)))
		out[i], out[j] = out[j], out[i]
	}
	if len(out) > 1 && len(forbidden) == len(out) {
		same := true
		for i := range out {
			same = same && out[i] == forbidden[i]
		}
		if same {
			out = append(out[1:], out[0])
		}
	}
	return out
}

// Order returns the questions of an activity in the order this learner sees them, already cut to the pool. seed is the
// course key, so an update of the course keeps the choice.
func Order(seed string, l *Lesson, a *Activity) []*Question {
	ids := make([]string, len(a.Questions))
	for i, q := range a.Questions {
		ids[i] = q.ID
	}
	if a.Randomize {
		ids = shuffle(ids, seed+":"+Key(l.ID, a.ID)+":questions", nil)
	}
	if a.PoolSize > 0 && a.PoolSize < len(ids) {
		ids = ids[:a.PoolSize]
	}
	out := make([]*Question, 0, len(ids))
	for _, id := range ids {
		out = append(out, a.Question(id))
	}
	return out
}

func empty(raw json.RawMessage) bool {
	s := strings.TrimSpace(string(raw))
	return s == "" || s == "null"
}

// Usable reports whether a stored answer still fits the question: after an update an option may be gone.
func (q *Question) Usable(raw json.RawMessage, eval Evaluate) bool {
	if empty(raw) {
		return false
	}
	has := func(items []Item, id string) bool {
		for _, it := range items {
			if it.ID == id {
				return true
			}
		}
		return false
	}
	var one string
	var many []string
	switch q.Type {
	case "multiple_choice":
		return json.Unmarshal(raw, &one) == nil && has(q.Options, one)
	case "multiple_select":
		if json.Unmarshal(raw, &many) != nil {
			return false
		}
		for _, id := range many {
			if !has(q.Options, id) {
				return false
			}
		}
	case "ordering":
		if json.Unmarshal(raw, &many) != nil || len(many) != len(q.Items) {
			return false
		}
		for _, id := range many {
			if !has(q.Items, id) {
				return false
			}
		}
	case "matching":
		var m map[string]string
		if json.Unmarshal(raw, &m) != nil {
			return false
		}
		for p, r := range m {
			if !has(q.Premises, p) || (r != "" && !has(q.Responses, r)) {
				return false
			}
		}
	case "expression", "code": // also one that isn't finished
		return json.Unmarshal(raw, &one) == nil
	case "matrix":
		return q.matrix(raw)
	case "manipulative", "observation":
		return !eval(q, raw).Invalid
	}
	return true
}

// matrix reports whether an answer has the shape of the question's own. An entry can be half typed.
func (q *Question) matrix(raw json.RawMessage) bool {
	var got, want [][]any
	if json.Unmarshal(raw, &got) != nil || json.Unmarshal(q.Answer, &want) != nil || len(got) != len(want) {
		return false
	}
	for i, row := range got {
		if len(row) != len(want[i]) {
			return false
		}
		for _, entry := range row {
			switch entry.(type) {
			case nil, string, float64:
			default:
				return false
			}
		}
	}
	return true
}

// Points is what was earned out of what was possible.
type Points struct {
	Earned   float64 `json:"earned"`
	Possible float64 `json:"possible"`
}

// AssessmentState is an assessment as shown: its score now, with any self-review counted in.
type AssessmentState struct {
	Submitted     bool    `json:"submitted"`
	Score         float64 `json:"score"`
	Possible      float64 `json:"possible"`
	Passed        *bool   `json:"passed"`
	PendingManual bool    `json:"pendingManual"`
	SelfReviewed  bool    `json:"selfReviewed,omitempty"`
	Automatic     Points  `json:"automatic"`
	Attempts      int     `json:"attempts"`
	SubmittedAt   string  `json:"submittedAt"`
}

// QuestionState is an answer with its verdict.
type QuestionState struct {
	Response  json.RawMessage `json:"response"`
	Complete  bool            `json:"complete"`
	Correct   *bool           `json:"correct"`
	Attempted bool            `json:"attempted"`
	Checked   bool            `json:"checked"`
	Earned    *float64        `json:"earned"`
	Attempts  int             `json:"attempts"`
}

// State is what follows from the records: every verdict and what is complete.
type State struct {
	Questions   map[string]QuestionState
	Assessments map[string]AssessmentState
	Activities  map[string]bool
	Lessons     map[string]bool
	// LessonsDone of LessonsTotal lessons are complete.
	LessonsDone, LessonsTotal int
}

// Percent is how much of the course is complete, by lessons.
func (s *State) Percent() int {
	if s.LessonsTotal == 0 {
		return 0
	}
	return int(math.Round(100 * float64(s.LessonsDone) / float64(s.LessonsTotal)))
}

// Derive works everything out from the records.
func Derive(seed string, c *Course, r *Records, eval Evaluate) *State {
	s := &State{Questions: map[string]QuestionState{}, Assessments: map[string]AssessmentState{}, Activities: map[string]bool{}, Lessons: map[string]bool{}, LessonsTotal: len(c.list)}
	for _, l := range c.list {
		all := true
		for _, a := range l.Activities {
			key := Key(l.ID, a.ID)
			for _, q := range a.Questions {
				if v, ok := question(Key(key, q.ID), a, q, r, eval); ok {
					s.Questions[Key(key, q.ID)] = v
				}
			}
			if v, ok := assessment(seed, c, l, a, r); ok {
				s.Assessments[key] = v
			}
			done := activityDone(seed, l, a, r, s, eval)
			s.Activities[key] = done
			all = all && done
		}
		if l.Completion != nil {
			all = met(seed, l, r, s, eval, l.Completion, 1)
		}
		s.Lessons[l.ID] = all
		if all {
			s.LessonsDone++
		}
	}
	return s
}

func question(key string, a *Activity, q *Question, r *Records, eval Evaluate) (QuestionState, bool) {
	ans, ok := r.Answers[key]
	if !ok || !q.Usable(ans.Response, eval) {
		return QuestionState{}, false
	}
	v := QuestionState{Response: ans.Response, Attempted: true, Checked: ans.Checked, Attempts: ans.Attempts, Complete: ans.Done}
	if ans.Checked {
		got := eval(q, ans.Response)
		v.Correct = got.Correct
		if q.Scored() {
			v.Earned = got.Earned
		}
		v.Complete = v.Complete || q.enough(a, got)
	}
	return v, true
}

// Submit scores an assessment from the stored answers. missing lists the required questions that still need an answer;
// when it isn't empty nothing was submitted.
func Submit(seed string, l *Lesson, a *Activity, r *Records, eval Evaluate, now time.Time) (out Assessment, missing []string) {
	key := Key(l.ID, a.ID)
	for _, q := range Order(seed, l, a) {
		ans := r.Answers[Key(key, q.ID)]
		var v Verdict
		if q.Usable(ans.Response, eval) {
			v = eval(q, ans.Response)
		}
		if q.Required && !v.Complete {
			missing = append(missing, q.ID)
			continue
		}
		if v.Complete && q.Scored() && q.Points > 0 {
			out.Possible += q.Points
			if v.Earned != nil {
				out.Earned += *v.Earned
			}
		}
	}
	if len(missing) > 0 {
		return Assessment{}, missing
	}
	out.Attempts, out.At = r.Assessments[key].Attempts+1, now.UnixMilli()
	return out, nil
}

// Fraction is how much of the points a review gives, from 0 to 1.
func (c *Course) Fraction(l *Lesson, rubric string, points float64, v Review) (got, of float64, ok bool) {
	if rb := c.Rubric(l, rubric); rb != nil {
		for _, cr := range rb.Criteria {
			top := 0.0
			chosen := false
			for _, lv := range cr.Levels {
				top = math.Max(top, lv.Points)
				if lv.ID == v.Levels[cr.ID] {
					got += lv.Points
					chosen = true
				}
			}
			if !chosen {
				return 0, 0, false
			}
			of += top
		}
		return got, of, true
	}
	if v.Points == nil {
		return 0, 0, false
	}
	return math.Min(math.Max(*v.Points, 0), points), points, true
}

// Review returns the learner's review of an answer or an assignment, unless what it is about changed since.
func (r *Records) Review(key string) (Review, bool) {
	v, ok := r.Reviews[key]
	return v, ok && v.At >= r.Answers[key].Changed && v.At >= r.Handins[key].At
}

func assessment(seed string, c *Course, l *Lesson, a *Activity, r *Records) (AssessmentState, bool) {
	key := Key(l.ID, a.ID)
	sub, ok := r.Assessments[key]
	if !ok || a.Type != "assessment" {
		return AssessmentState{}, false
	}
	v := AssessmentState{Submitted: true, Automatic: Points{sub.Earned, sub.Possible}, Attempts: sub.Attempts, SubmittedAt: time.UnixMilli(sub.At).UTC().Format(time.RFC3339Nano)}
	earned, possible := sub.Earned, sub.Possible
	for _, q := range Order(seed, l, a) {
		if !q.Manual() || q.Points == 0 { // without points it changes no score, so nothing waits for it
			continue
		}
		rv, ok := r.Review(Key(key, q.ID))
		var got, of float64
		if ok {
			got, of, ok = c.Fraction(l, q.Rubric, q.Points, rv)
		}
		if !ok {
			v.PendingManual = v.PendingManual || q.Required
			continue
		}
		v.SelfReviewed = true
		if of > 0 {
			earned += got / of * q.Points
			possible += q.Points
		}
	}
	if v.PendingManual {
		earned, possible, v.SelfReviewed = sub.Earned, sub.Possible, false
	}
	v.Possible = possible
	if possible > 0 {
		v.Score = earned / possible
	}
	if a.PassingScore != nil && !v.PendingManual && possible > 0 {
		pass := v.Score >= *a.PassingScore
		v.Passed = &pass
	}
	return v, true
}

func activityDone(seed string, l *Lesson, a *Activity, r *Records, s *State, eval Evaluate) bool {
	key := Key(l.ID, a.ID)
	switch a.Type {
	case "notes":
		return r.Done[key]
	case "assignment":
		_, ok := r.Handins[key]
		return ok
	case "assessment":
		// With nothing to earn there is nothing to pass.
		v, ok := s.Assessments[key]
		return ok && (a.PassingScore == nil || v.Passed != nil && *v.Passed || !v.PendingManual && v.Possible == 0)
	}
	mode := a.Mode()
	if mode == "ungraded" && r.Done[key] {
		return true
	}
	required := false
	for _, q := range Order(seed, l, a) {
		if !q.Required {
			continue
		}
		required = true
		v, ok := s.Questions[Key(key, q.ID)]
		if !ok {
			return false
		}
		given := func() bool { return !empty(v.Response) && answered(q, v.Response, eval) }
		switch {
		case mode == "completion" || q.Evaluation == "completion":
			ok = v.Complete
		case mode == "ungraded" || q.Evaluation == "ungraded":
			ok = given()
		default:
			ok = (v.Checked || v.Attempts > 0) && given()
		}
		if !ok {
			return false
		}
	}
	return required || r.Viewed[key]
}

// answered reports whether something usable was answered, whatever its length.
func answered(q *Question, raw json.RawMessage, eval Evaluate) bool {
	if q.Type == "essay" || q.Type == "open_response" {
		var text string
		return json.Unmarshal(raw, &text) == nil && strings.TrimSpace(text) != ""
	}
	return eval(q, raw).Complete
}

func met(seed string, l *Lesson, r *Records, s *State, eval Evaluate, rule *Rule, depth int) bool {
	if depth > 8 {
		return false
	}
	list, any := rule.All, false
	if len(list) == 0 {
		list, any = rule.Any, true
	}
	left := false
	for i := range list {
		x := &list[i]
		var ok bool
		if x.Requirement != "" {
			a := x.target(l)
			// A condition on a question the pool didn't give this learner doesn't count.
			if x.Question != "" && a != nil && !given(seed, l, a, x.Question) {
				continue
			}
			ok = a != nil && condition(seed, l, a, r, s, eval, x)
		} else {
			ok = met(seed, l, r, s, eval, x, depth+1)
		}
		left = true
		if ok == any {
			return any
		}
	}
	return left && !any
}

func given(seed string, l *Lesson, a *Activity, question string) bool {
	for _, q := range Order(seed, l, a) {
		if q.ID == question {
			return true
		}
	}
	return false
}

func (r *Rule) target(l *Lesson) *Activity {
	if r.Activity != "" {
		return l.Activity(r.Activity)
	}
	for _, a := range l.Activities {
		if a.Question(r.Question) != nil {
			return a
		}
	}
	return nil
}

func condition(seed string, l *Lesson, a *Activity, r *Records, s *State, eval Evaluate, c *Rule) bool {
	key := Key(l.ID, a.ID)
	_, handedIn := r.Handins[key]
	var targets, required []*Question
	for _, q := range Order(seed, l, a) {
		if c.Question != "" && q.ID != c.Question {
			continue
		}
		targets = append(targets, q)
		if q.Required || c.Question != "" {
			required = append(required, q)
		}
	}
	state := func(q *Question) QuestionState { return s.Questions[Key(key, q.ID)] }
	every := func(ok func(q *Question) bool) bool {
		for _, q := range required {
			if !ok(q) {
				return false
			}
		}
		return true
	}
	switch c.Requirement {
	case "viewed":
		return r.Viewed[key]
	case "attempted":
		if a.Type == "assignment" {
			return handedIn
		}
		for _, q := range targets {
			if state(q).Attempted {
				return true
			}
		}
		return false
	case "answered":
		if a.Type == "assignment" {
			return handedIn
		}
		return every(func(q *Question) bool { v := state(q); return v.Attempted && eval(q, v.Response).Complete })
	case "submitted":
		if a.Type == "assignment" {
			return handedIn
		}
		if a.Type == "assessment" {
			return s.Assessments[key].Submitted
		}
		return len(targets) > 0 && every(func(q *Question) bool { return state(q).Attempts > 0 })
	case "passed":
		if c.Question != "" || a.Type != "assessment" {
			return len(required) > 0 && every(func(q *Question) bool { v := state(q).Correct; return v != nil && *v })
		}
		v := s.Assessments[key]
		if !v.Submitted || v.PendingManual || v.Possible == 0 || v.Passed != nil && !*v.Passed {
			return false
		}
		if c.MinimumScore == nil {
			return v.Passed != nil
		}
		return v.Score >= *c.MinimumScore
	case "manually_marked_complete":
		if c.Question != "" {
			return r.Done[Key(key, c.Question)]
		}
		return r.Done[key]
	}
	return false
}
