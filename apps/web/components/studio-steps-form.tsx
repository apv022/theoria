"use client";

import {
  newQuestion,
  type AuthoringQuestion,
  type AuthoringQuestionType,
  type Figure,
  type Steps,
} from "@theoria/authoring";
import {
  ChoiceField,
  data,
  IdField,
  list,
  ListEditor,
  patched,
  TextField,
  type Data,
} from "./studio-fields";
import { freshId } from "./studio-figure-form";
import {
  CandidateFields,
  isCandidateType,
  Settings,
} from "./studio-question-form";
import { QuestionSemanticsEditor } from "./studio-question-semantics";

/** Types that say at once whether an answer is right, which is what a check is for. */
const checkTypes: readonly AuthoringQuestionType[] = [
  "multiple_choice",
  "true_false",
  "numeric",
  "short_answer",
  "expression",
  "matrix",
  "manipulative",
];

function Check({
  check,
  taken,
  figures,
  onChange,
}: {
  readonly check: Data | undefined;
  /** Ids of the questions of this lesson. */
  readonly taken: readonly string[];
  readonly figures: readonly Figure[];
  readonly onChange: (check: unknown) => void;
}) {
  const question = check as unknown as AuthoringQuestion | undefined;
  const set = (patch: Data) => onChange(patched(check ?? {}, patch));
  const settable = figures.find((figure) => figure.parameters?.length);
  return (
    <fieldset className="studio-list">
      <legend>Question before the next step</legend>
      <ChoiceField
        label="Type"
        value={question?.type}
        none="No question"
        options={checkTypes
          .filter((type) => type !== "manipulative" || settable)
          .map((type) => ({ value: type, label: type.replaceAll("_", " ") }))}
        onChange={(type) => {
          if (type === undefined) return onChange(undefined);
          const {
            points: _points,
            required: _required,
            ...made
          } = newQuestion(type as AuthoringQuestionType, taken, settable);
          void _points;
          void _required;
          onChange({
            ...made,
            ...(question ? { id: question.id, prompt: question.prompt } : {}),
          });
        }}
        hint="It never counts. A learner can also go on without answering."
      />
      {question ? (
        <>
          <TextField
            required
            rows={2}
            label="Prompt"
            value={question.prompt}
            onChange={(prompt) => set({ prompt })}
          />
          {isCandidateType(question.type) ? null : (
            <QuestionSemanticsEditor question={question} onApply={set} />
          )}
          <CandidateFields
            question={question}
            figures={figures}
            onChange={set}
          />
          <div className="form-columns">
            <TextField
              label="Hint"
              value={question.hint}
              onChange={(hint) => set({ hint })}
            />
            <TextField
              label="Explanation"
              value={question.explanation}
              onChange={(explanation) => set({ explanation })}
            />
          </div>
        </>
      ) : null}
    </fieldset>
  );
}

/** A worked example: its steps, and what each one shows or asks. */
export function StepsForm({
  steps,
  questions,
  figures,
  onChange,
}: {
  /** Ids of the questions of this lesson. */
  readonly questions: readonly string[];
  readonly steps: Steps;
  readonly figures: readonly Figure[];
  readonly onChange: (steps: Steps) => void;
}) {
  const set = (patch: Data) => onChange(patched(steps, patch));
  const items = list(steps.steps);
  const settable = figures.filter((figure) => figure.parameters?.length);
  return (
    <>
      <div className="form-columns">
        <IdField
          label="Id"
          value={steps.id}
          onChange={(id) => set({ id })}
          path={["id"]}
        />
        <TextField
          required
          label="Title"
          value={steps.title}
          onChange={(title) => set({ title })}
          path={["title"]}
        />
      </div>
      <TextField
        rows={3}
        label="Introduction"
        value={steps.introduction}
        onChange={(introduction) => set({ introduction })}
        path={["introduction"]}
        hint="The problem. Markdown and formulas between dollar signs."
      />
      <ListEditor
        title="Steps"
        hint="The learner opens one after the other."
        items={items}
        minimum={1}
        path={["steps"]}
        onChange={(next) => set({ steps: next })}
        make={() => ({
          id: freshId(
            `step${items.length + 1}`,
            items.map((item) => String(item.id)),
          ),
          title: `Step ${items.length + 1}`,
          content: "Say what you do and why.",
        })}
        addLabel="Add a step"
        summary={(item, index) => (
          <>
            <strong>{index + 1}</strong> {String(item.title ?? item.content)}
          </>
        )}
      >
        {(item, change, index) => {
          const path = ["steps", index];
          const shown = data(item.figure);
          return (
            <>
              <div className="form-columns">
                <IdField
                  label="Id"
                  value={String(item.id)}
                  onChange={(id) => change({ id })}
                  path={[...path, "id"]}
                />
                <TextField
                  label="Title"
                  value={item.title}
                  onChange={(title) => change({ title })}
                  path={[...path, "title"]}
                />
              </div>
              <TextField
                required
                rows={5}
                label="Text"
                value={item.content}
                onChange={(content) => change({ content })}
                path={[...path, "content"]}
              />
              <TextField
                rows={2}
                label="Hint, before the step is opened"
                value={item.hint}
                onChange={(hint) => change({ hint })}
                path={[...path, "hint"]}
              />
              <ChoiceField
                label="Figure of the lesson to set"
                value={shown.id}
                none="None"
                options={settable.map((figure) => figure.id)}
                onChange={(id) => {
                  const first = settable.find((figure) => figure.id === id)
                    ?.parameters?.[0];
                  change({
                    figure: first
                      ? { id, set: { [first.id]: first.value } }
                      : undefined,
                  });
                }}
                path={[...path, "figure"]}
              />
              {shown.id ? (
                <Settings
                  label="It is set to"
                  figure={figures.find((figure) => figure.id === shown.id)}
                  value={shown.set}
                  onChange={(next) =>
                    change({ figure: { ...shown, set: next } })
                  }
                />
              ) : null}
              <Check
                check={item.check as Data | undefined}
                taken={questions}
                figures={figures}
                onChange={(check) => change({ check })}
              />
            </>
          );
        }}
      </ListEditor>
      <TextField
        rows={2}
        label="Conclusion"
        value={steps.conclusion}
        onChange={(conclusion) => set({ conclusion })}
        path={["conclusion"]}
      />
    </>
  );
}
