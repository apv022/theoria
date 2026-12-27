package pack

import (
	"encoding/json"
	"fmt"

	mcf "github.com/apv022/mcf-go"

	"github.com/apv022/theoria/apps/sol/internal/learn"
)

// Evaluate judges one answer by the format's rules.
func Evaluate(question, response json.RawMessage) learn.Verdict {
	var q mcf.Question
	if json.Unmarshal(question, &q) != nil {
		return learn.Verdict{}
	}
	e, err := mcf.Evaluate(&q, response)
	if err != nil {
		return learn.Verdict{}
	}
	v := learn.Verdict{Complete: e.Complete, Correct: e.Correct, Earned: e.Earned}
	if q.Type == "essay" || q.Type == "open_response" {
		need := func(want, got int, one, many string) {
			if got < want {
				if want != 1 {
					one = many
				}
				v.Feedback = append(v.Feedback, fmt.Sprintf(one, want, got))
			}
		}
		need(q.MinimumWords, e.Words, "Write at least %d word. You have %d.", "Write at least %d words. You have %d.")
		need(q.MinimumSentences, e.Sentences, "Write at least %d sentence. You have %d.", "Write at least %d sentences. You have %d.")
		if len(q.Keywords) > 0 {
			want := q.MinimumKeywords
			if want == 0 {
				want = len(q.Keywords)
			}
			need(want, e.Keywords, "Bring in at least %d of the ideas this question is about. You have %d.", "Bring in at least %d of the ideas this question is about. You have %d.")
		}
	}
	return v
}
