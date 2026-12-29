// Package learn is what Theoria knows about studying: the shape of a course as the reader needs it, which
// questions a learner is shown, how a stored answer becomes a verdict, and when an activity, a lesson and a course are
// done. It has no storage and no network. The browser runs the same rules (packages/reader); test/rules.mjs compares both.
package learn

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync"
)

// Item is an option, premise, response or ordering item.
type Item struct {
	ID       string   `json:"id"`
	Text     string   `json:"text"`
	Feedback string   `json:"feedback,omitempty"`
	Weight   *float64 `json:"weight,omitempty"`
}

// Question is one question. Raw is the whole normalized object, which the evaluator reads.
type Question struct {
	ID           string          `json:"id"`
	Type         string          `json:"type"`
	Prompt       string          `json:"prompt"`
	Hint         string          `json:"hint,omitempty"`
	Explanation  string          `json:"explanation,omitempty"`
	Options      []Item          `json:"options,omitempty"`
	Premises     []Item          `json:"premises,omitempty"`
	Responses    []Item          `json:"responses,omitempty"`
	Items        []Item          `json:"items,omitempty"`
	Answer       json.RawMessage `json:"answer,omitempty"`
	Unit         string          `json:"unit,omitempty"`
	Points       float64         `json:"points"`
	Required     bool            `json:"required"`
	Evaluation   string          `json:"evaluation,omitempty"`
	Rubric       string          `json:"rubric,omitempty"`
	MinWords     float64         `json:"minimum_words,omitempty"`
	MinSentences float64         `json:"minimum_sentences,omitempty"`
	Keywords     []string        `json:"keywords,omitempty"`

	// MCF 1.2
	Figure    string          `json:"figure,omitempty"` // id of a figure of the lesson
	Columns   json.RawMessage `json:"columns,omitempty"`
	MinRows   int             `json:"minimum_rows,omitempty"`
	Variables json.RawMessage `json:"variables,omitempty"`
	Language  string          `json:"language,omitempty"`
	Starter   string          `json:"starter,omitempty"`
	Solution  string          `json:"solution,omitempty"`
	Tests     json.RawMessage `json:"tests,omitempty"`

	Raw json.RawMessage `json:"-"`
	// Drawn is the figure that the answer is judged with, set when the course is decoded.
	Drawn *Block `json:"-"`

	once     sync.Once
	compiled any
}

// Compiled returns what the evaluator made of the question, which it makes once.
func (q *Question) Compiled(compile func() any) any {
	q.once.Do(func() { q.compiled = compile() })
	return q.compiled
}

// UnmarshalJSON keeps the object as it came next to the fields used here.
func (q *Question) UnmarshalJSON(b []byte) error {
	type plain Question
	q.Points, q.Required = 1, true
	if err := json.Unmarshal(b, (*plain)(q)); err != nil {
		return err
	}
	q.Raw = append(json.RawMessage(nil), b...)
	return nil
}

// Manual reports whether a person has to judge the answer.
func (q *Question) Manual() bool {
	return q.Evaluation == "manual" || (q.Evaluation == "" && (q.Type == "essay" || q.Type == "code"))
}

// Scored reports whether an automatic verdict counts towards a score.
func (q *Question) Scored() bool {
	return !slices.Contains([]string{"essay", "open_response", "observation", "code"}, q.Type) && (q.Evaluation == "" || q.Evaluation == "automatic")
}

// Block is one part of the text of an activity in MCF 1.2. Only the ones the program has a use for are kept apart.
type Block struct {
	Kind     string          `json:"kind"`
	Figure   json.RawMessage `json:"figure,omitempty"`
	Datasets json.RawMessage `json:"datasets,omitempty"`
	Steps    json.RawMessage `json:"steps,omitempty"`
}

// Figure is what a person without the picture gets to know about a figure.
type Figure struct {
	ID          string `json:"id"`
	Title       string `json:"title,omitempty"`
	Description string `json:"description"`
	Caption     string `json:"caption,omitempty"`
	Parameters  []struct {
		ID      string          `json:"id"`
		Label   string          `json:"label"`
		Type    string          `json:"type,omitempty"`
		Unit    string          `json:"unit,omitempty"`
		Value   any             `json:"value"`
		Minimum *float64        `json:"minimum,omitempty"`
		Maximum *float64        `json:"maximum,omitempty"`
		Step    *float64        `json:"step,omitempty"`
		Choices json.RawMessage `json:"choices,omitempty"`
	} `json:"parameters,omitempty"`
	Views []struct {
		Title       string `json:"title,omitempty"`
		Description string `json:"description,omitempty"`
	} `json:"views,omitempty"`
	Fallback struct {
		Text string `json:"text,omitempty"`
	} `json:"fallback,omitzero"`
}

// Steps is a worked example.
type Steps struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	Introduction string `json:"introduction,omitempty"`
	Steps        []struct {
		Title   string `json:"title,omitempty"`
		Content string `json:"content"`
		Check   *struct {
			Prompt string `json:"prompt"`
		} `json:"check,omitempty"`
	} `json:"steps"`
	Conclusion string `json:"conclusion,omitempty"`
}

// Read decodes a figure or a worked example; the other result is nil.
func (b *Block) Read() (*Figure, *Steps) {
	switch b.Kind {
	case "figure":
		if f := new(Figure); json.Unmarshal(b.Figure, f) == nil {
			return f, nil
		}
	case "steps":
		if s := new(Steps); json.Unmarshal(b.Steps, s) == nil {
			return nil, s
		}
	}
	return nil, nil
}

// Submission says what an assignment accepts.
type Submission struct {
	Modes              []string `json:"modes"`
	MinimumFiles       int      `json:"minimum_files,omitempty"`
	MaximumFiles       int      `json:"maximum_files,omitempty"`
	AcceptedMediaTypes []string `json:"accepted_media_types,omitempty"`
	MaximumFileSize    int64    `json:"maximum_file_size,omitempty"`
}

// Activity is a part of a lesson.
type Activity struct {
	ID           string      `json:"id"`
	Type         string      `json:"type"`
	Title        string      `json:"title,omitempty"`
	Content      string      `json:"content"`
	Questions    []*Question `json:"questions"`
	Blocks       []*Block    `json:"blocks,omitempty"` // MCF 1.2
	PassingScore *float64    `json:"passing_score,omitempty"`
	Randomize    bool        `json:"randomize,omitempty"`
	PoolSize     int         `json:"question_pool_size,omitempty"`
	Evaluation   string      `json:"evaluation,omitempty"`
	Submission   *Submission `json:"submission,omitempty"`
	Rubric       string      `json:"rubric,omitempty"`
}

// Question finds a question by id.
func (a *Activity) Question(id string) *Question {
	for _, q := range a.Questions {
		if q.ID == id {
			return q
		}
	}
	return nil
}

// Mode is how the activity is evaluated: as declared, or as section 13.1 of the format derives it.
func (a *Activity) Mode() string {
	if a.Evaluation != "" {
		return a.Evaluation
	}
	switch a.Type {
	case "notes":
		return "ungraded"
	case "assignment":
		return "manual"
	}
	mode := "automatic"
	for _, q := range a.Questions {
		if !q.Required {
			continue
		}
		if q.Manual() {
			return "manual"
		}
		if q.Evaluation == "completion" {
			mode = "completion"
		}
	}
	return mode
}

// Rule is a completion expression or, when Requirement is set, one condition.
type Rule struct {
	All          []Rule   `json:"all,omitempty"`
	Any          []Rule   `json:"any,omitempty"`
	Activity     string   `json:"activity,omitempty"`
	Question     string   `json:"question,omitempty"`
	Requirement  string   `json:"requirement,omitempty"`
	MinimumScore *float64 `json:"minimum_score,omitempty"`
}

// Lesson is a page of a course.
type Lesson struct {
	ID          string      `json:"id"`
	Title       string      `json:"title"`
	Description string      `json:"description,omitempty"`
	Source      string      `json:"source,omitempty"`
	Activities  []*Activity `json:"activities"`
	Rubrics     []Rubric    `json:"rubrics,omitempty"`
	Completion  *Rule       `json:"completion,omitempty"`
}

// Activity finds an activity by id.
func (l *Lesson) Activity(id string) *Activity {
	for _, a := range l.Activities {
		if a.ID == id {
			return a
		}
	}
	return nil
}

// Chapter groups lessons.
type Chapter struct {
	ID      string    `json:"id"`
	Title   string    `json:"title"`
	Lessons []*Lesson `json:"lessons"`
}

// Rubric is how a person judges an answer.
type Rubric struct {
	ID       string      `json:"id"`
	Title    string      `json:"title,omitempty"`
	Criteria []Criterion `json:"criteria"`
}

// Criterion is one thing a rubric looks at.
type Criterion struct {
	ID          string  `json:"id"`
	Description string  `json:"description"`
	Levels      []Level `json:"levels"`
}

// Level is one step of a criterion.
type Level struct {
	ID          string  `json:"id"`
	Description string  `json:"description"`
	Points      float64 `json:"points"`
}

// Course is a package a learner can open: a course, a module or a single lesson, always with chapters.
type Course struct {
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Version     string    `json:"version"`
	MCF         string    `json:"mcf"`
	Kind        string    `json:"kind"`
	Language    string    `json:"language"`
	Description string    `json:"description,omitempty"`
	Chapters    []Chapter `json:"chapters"`
	Rubrics     []Rubric  `json:"rubrics,omitempty"`

	byID map[string]*Lesson
	list []*Lesson
}

// ErrNotReadable means the package is valid but is not something to study.
type ErrNotReadable struct{ Kind string }

func (e ErrNotReadable) Error() string {
	return fmt.Sprintf("this is a %s, which holds material for other courses and can't be studied by itself", strings.ReplaceAll(e.Kind, "_", " "))
}

// Decode reads the normalized package JSON.
func Decode(pkg []byte) (*Course, error) {
	var v struct {
		Course
		SourceKind string    `json:"sourceKind"`
		Lessons    []*Lesson `json:"lessons"`
		Lesson     *Lesson   `json:"lesson"`
	}
	if err := json.Unmarshal(pkg, &v); err != nil {
		return nil, fmt.Errorf("course: %w", err)
	}
	c := v.Course
	switch c.Kind {
	case "course":
		if v.SourceKind != "" {
			c.Kind = v.SourceKind
		}
	case "module":
		c.Chapters = []Chapter{{ID: "module", Title: c.Title, Lessons: v.Lessons}}
	case "lesson":
		if v.Lesson != nil {
			c.Chapters = []Chapter{{ID: "lesson", Title: c.Title, Lessons: []*Lesson{v.Lesson}}}
		}
	default:
		return nil, ErrNotReadable{c.Kind}
	}
	c.byID = map[string]*Lesson{}
	for _, ch := range c.Chapters {
		for _, l := range ch.Lessons {
			if l == nil {
				continue
			}
			c.list = append(c.list, l)
			c.byID[l.ID] = l
			l.link()
		}
	}
	if len(c.list) == 0 {
		return nil, fmt.Errorf("this course has no lessons")
	}
	return &c, nil
}

// link gives the questions of a lesson the figures they name.
func (l *Lesson) link() {
	figures := map[string]*Block{}
	for _, a := range l.Activities {
		for _, b := range a.Blocks {
			if f, _ := b.Read(); f != nil {
				figures[f.ID] = b
			}
		}
	}
	for _, a := range l.Activities {
		for _, q := range a.Questions {
			q.Drawn = figures[q.Figure]
		}
	}
}

// Lessons lists every lesson in order.
func (c *Course) Lessons() []*Lesson { return c.list }

// Lesson finds a lesson by id.
func (c *Course) Lesson(id string) *Lesson { return c.byID[id] }

// Counts returns how many activities and questions there are.
func (c *Course) Counts() (activities, questions int) {
	for _, l := range c.list {
		activities += len(l.Activities)
		for _, a := range l.Activities {
			questions += len(a.Questions)
		}
	}
	return
}

// Rubric finds a rubric: the lesson's own first, then the package's.
func (c *Course) Rubric(l *Lesson, id string) *Rubric {
	if id == "" {
		return nil
	}
	for i := range l.Rubrics {
		if l.Rubrics[i].ID == id {
			return &l.Rubrics[i]
		}
	}
	for i := range c.Rubrics {
		if c.Rubrics[i].ID == id {
			return &c.Rubrics[i]
		}
	}
	return nil
}
