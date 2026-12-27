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
	// Checked is set once the learner asked for the verdict; Attempts counts how often.
	Checked  bool `json:"c,omitempty"`
	Attempts int  `json:"n,omitempty"`
}

// Assessment is a submitted assessment: what was earned automatically, out of what, at that moment.
type Assessment struct {
	Earned   float64 `json:"e"`
	Possible float64 `json:"p"`
	// Manual is set when a required answer has to be judged by a person.
	Manual   bool  `json:"m,omitempty"`
	Attempts int   `json:"n"`
	At       int64 `json:"at"`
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
}

// Evaluate judges one answer by the format's rules (mcf-go). question is the normalized question object.
type Evaluate func(question, response json.RawMessage) Verdict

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
func (q *Question) Usable(raw json.RawMessage) bool {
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
	}
	return true
}

// AssessmentState is an assessment as shown: its score now, with any self-review counted in.
type AssessmentState struct {
	Submitted     bool    `json:"submitted"`
	Score         float64 `json:"score"`
	Possible      float64 `json:"possible"`
	Passed        *bool   `json:"passed"`
	PendingManual bool    `json:"pendingManual"`
	SelfReviewed  bool    `json:"selfReviewed,omitempty"`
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
			all = met(l, r, s, eval, l.Completion, 1)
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
	if !ok || !q.Usable(ans.Response) {
		return QuestionState{}, false
	}
	v := QuestionState{Response: ans.Response, Attempted: true, Checked: ans.Checked, Attempts: ans.Attempts}
	_, submitted := r.Assessments[key[:strings.LastIndexByte(key, ':')]]
	if !ans.Checked && !submitted {
		return v, true
	}
	got := eval(q.Raw, ans.Response)
	v.Correct, v.Earned, v.Complete = got.Correct, got.Earned, got.Complete
	if a.Type == "practice" && q.Objective() {
		v.Complete = got.Correct != nil && *got.Correct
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
		if q.Usable(ans.Response) {
			v = eval(q.Raw, ans.Response)
		}
		if q.Required && !v.Complete {
			missing = append(missing, q.ID)
			continue
		}
		if q.Manual() && q.Required {
			out.Manual = true
		}
		if q.Scored() && q.Points > 0 && (q.Required || v.Complete) {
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

func assessment(seed string, c *Course, l *Lesson, a *Activity, r *Records) (AssessmentState, bool) {
	key := Key(l.ID, a.ID)
	sub, ok := r.Assessments[key]
	if !ok || a.Type != "assessment" {
		return AssessmentState{}, false
	}
	v := AssessmentState{Submitted: true, PendingManual: sub.Manual, Attempts: sub.Attempts, SubmittedAt: time.UnixMilli(sub.At).UTC().Format(time.RFC3339Nano)}
	earned, possible := sub.Earned, sub.Possible
	if sub.Manual {
		all := true
		e, p := earned, possible
		for _, q := range Order(seed, l, a) {
			if !q.Manual() {
				continue
			}
			got, of, ok := c.Fraction(l, q.Rubric, q.Points, r.Reviews[Key(key, q.ID)])
			if !ok {
				all = all && !q.Required
				continue
			}
			if of > 0 {
				e += got / of * q.Points
				p += q.Points
			}
		}
		if all {
			earned, possible, v.PendingManual, v.SelfReviewed = e, p, false, true
		}
	}
	v.Possible = possible
	if possible > 0 {
		v.Score = earned / possible
	}
	if a.PassingScore != nil && !v.PendingManual {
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
		v, ok := s.Assessments[key]
		return ok && (a.PassingScore == nil || (v.Passed != nil && *v.Passed))
	}
	if a.Evaluation == "ungraded" && r.Done[key] {
		return true
	}
	for _, q := range Order(seed, l, a) {
		if !q.Required {
			continue
		}
		v, ok := s.Questions[Key(key, q.ID)]
		if !ok {
			return false
		}
		switch a.Evaluation {
		case "manual":
		case "completion":
			if !v.Complete {
				return false
			}
		case "ungraded":
			if !eval(q.Raw, v.Response).Complete {
				return false
			}
		default:
			if !v.Checked {
				return false
			}
		}
	}
	return true
}

func met(l *Lesson, r *Records, s *State, eval Evaluate, rule *Rule, depth int) bool {
	if depth > 9 {
		return false
	}
	if rule.Requirement != "" {
		return condition(l, r, s, eval, rule)
	}
	list, any := rule.All, false
	if len(rule.Any) > 0 {
		list, any = rule.Any, true
	}
	if len(list) == 0 {
		return false
	}
	for i := range list {
		if met(l, r, s, eval, &list[i], depth+1) == any {
			return any
		}
	}
	return !any
}

func condition(l *Lesson, r *Records, s *State, eval Evaluate, c *Rule) bool {
	var a *Activity
	var q *Question
	if c.Activity != "" {
		a = l.Activity(c.Activity)
	} else {
		for _, x := range l.Activities {
			if x.Question(c.Question) != nil {
				a = x
				break
			}
		}
	}
	if a == nil {
		return false
	}
	if c.Question != "" {
		if q = a.Question(c.Question); q == nil {
			return false
		}
	}
	key := Key(l.ID, a.ID)
	answered := func(q *Question) bool {
		v, ok := s.Questions[Key(key, q.ID)]
		return ok && eval(q.Raw, v.Response).Complete
	}
	switch c.Requirement {
	case "viewed":
		return r.Viewed[key]
	case "attempted":
		if q != nil {
			return s.Questions[Key(key, q.ID)].Attempted
		}
		for _, x := range a.Questions {
			if s.Questions[Key(key, x.ID)].Attempted {
				return true
			}
		}
		return false
	case "answered":
		if q != nil {
			return answered(q)
		}
		for _, x := range a.Questions {
			if x.Required && !answered(x) {
				return false
			}
		}
		return true
	case "submitted":
		if a.Type == "assignment" {
			_, ok := r.Handins[key]
			return ok
		}
		return s.Assessments[key].Submitted
	case "passed":
		v := s.Assessments[key]
		if v.PendingManual || !v.Submitted {
			return false
		}
		if c.MinimumScore != nil && v.Score < *c.MinimumScore {
			return false
		}
		return c.MinimumScore != nil && v.Passed == nil || v.Passed != nil && *v.Passed
	case "manually_marked_complete":
		if q != nil {
			return r.Done[Key(key, q.ID)]
		}
		return r.Done[key]
	}
	return false
}
