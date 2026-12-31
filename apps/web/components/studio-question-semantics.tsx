"use client";

import type { AuthoringQuestion } from "@theoria/authoring";
import { useEffect, useState } from "react";

/** The fields that belong to the type of a question of MCF 1.1, as JSON. */
export function QuestionSemanticsEditor({
  question,
  onApply,
}: {
  readonly question: Omit<AuthoringQuestion, "points" | "required">;
  readonly onApply: (patch: Partial<AuthoringQuestion>, label: string) => void;
}) {
  const value = JSON.stringify(
    {
      answer: question.answer,
      answers: question.answers,
      options: question.options,
      premises: question.premises,
      responses: question.responses,
      items: question.items,
      tolerance: question.tolerance,
      unit: question.unit,
      normalization: question.normalization,
      scoring: question.scoring,
      reuse_responses: question.reuse_responses,
      minimum_words: question.minimum_words,
      minimum_sentences: question.minimum_sentences,
      keywords: question.keywords,
      minimum_keywords: question.minimum_keywords,
      evaluation: question.evaluation,
      rubric: question.rubric,
    },
    null,
    2,
  );
  const [buffer, setBuffer] = useState(value);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setBuffer(value);
    setInvalid(false);
  }, [question.id, value]);
  return (
    <label className="field">
      <span>Answer and type-specific fields (JSON)</span>
      <textarea
        rows={10}
        value={buffer}
        aria-invalid={invalid}
        onChange={(event) => {
          setBuffer(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => {
          try {
            onApply(JSON.parse(buffer), "Edit question semantics");
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
      />
      <small>
        Options accept weights and selected-option feedback. Matching, ordering,
        normalization, partial scoring, tolerances, and response reuse use their
        MCF field names. Valid JSON is applied when focus leaves this field.
      </small>
      {invalid ? (
        <strong role="alert">Fix the JSON before leaving this field.</strong>
      ) : null}
    </label>
  );
}
