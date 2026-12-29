package pack

import (
	"encoding/json"
	"fmt"
	"strings"

	mcf "github.com/apv022/mcf-go"

	"github.com/apv022/theoria/apps/sol/internal/learn"
)

// compile makes the library's question, with its figure, or nil.
func compile(q *learn.Question) any {
	out := new(mcf.Question)
	if json.Unmarshal(q.Raw, out) != nil {
		return nil
	}
	if q.Drawn != nil {
		b := mcf.Block{Kind: mcf.BlockFigure, Figure: q.Drawn.Figure}
		if len(q.Drawn.Datasets) > 0 && json.Unmarshal(q.Drawn.Datasets, &b.Datasets) != nil {
			return nil
		}
		f, err := mcf.NewFigure(&b)
		if err != nil {
			return nil
		}
		out.SetFigure(f)
	}
	return out
}

// Evaluate judges one answer by the format's rules.
func Evaluate(question *learn.Question, response json.RawMessage) learn.Verdict {
	q, ok := question.Compiled(func() any { return compile(question) }).(*mcf.Question)
	if !ok {
		return learn.Verdict{}
	}
	e, err := mcf.Evaluate(q, response)
	if err != nil {
		why := strings.TrimPrefix(err.Error(), "question "+q.ID+": ")
		return learn.Verdict{Invalid: true, Feedback: []string{why}}
	}
	v := learn.Verdict{Complete: e.Complete, Correct: e.Correct, Earned: e.Earned}
	for _, f := range e.Feedback {
		if f.Kind == "case" || f.Kind == "check" { // what is still open, or the typical error it shows
			v.Feedback = append(v.Feedback, f.Text)
		}
	}
	need := func(want, got int, one, many string) {
		if got < want {
			if want != 1 {
				one = many
			}
			v.Feedback = append(v.Feedback, fmt.Sprintf(one, want, got))
		}
	}
	switch q.Type {
	case "essay", "open_response":
		need(q.MinimumWords, e.Words, "Write at least %d word. You have %d.", "Write at least %d words. You have %d.")
		need(q.MinimumSentences, e.Sentences, "Write at least %d sentence. You have %d.", "Write at least %d sentences. You have %d.")
		if len(q.Keywords) > 0 {
			want := q.MinimumKeywords
			if want == 0 {
				want = len(q.Keywords)
			}
			need(want, e.Keywords, "Bring in at least %d of the ideas this question is about. You have %d.", "Bring in at least %d of the ideas this question is about. You have %d.")
		}
	case "observation":
		if !e.Complete {
			v.Feedback = append(v.Feedback, fmt.Sprintf("Fill in at least %d complete rows.", max(1, q.MinimumRows)))
		}
	}
	return v
}
