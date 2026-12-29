"use client";

/** What the question types of MCF 1.2 need to be written: answers, checks, columns, typical errors. */
import type { AuthoringQuestion, Figure } from "@theoria/authoring";
import { firstCheck } from "@theoria/authoring";
import {
  CheckField,
  ChoiceField,
  data,
  ExpressionField,
  list,
  ListEditor,
  NumberField,
  patched,
  RowsField,
  TextField,
  TupleField,
  type Data,
} from "./studio-fields";

export const candidateTypes = [
  "expression",
  "matrix",
  "manipulative",
  "observation",
  "code",
] as const;
const isCandidateType = (type: string): boolean =>
  (candidateTypes as readonly string[]).includes(type);
const withCases = ["numeric", "short_answer", "expression", "matrix"];

type Question = Omit<AuthoringQuestion, "points" | "required">;

function Tolerance({
  value,
  hint,
  onChange,
}: {
  readonly value: unknown;
  readonly hint: string;
  readonly onChange: (value: unknown) => void;
}) {
  const parts = typeof value === "number" ? { absolute: value } : data(value);
  const set = (patch: Data) => {
    const next = patched(parts as Data, patch);
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <div className="form-columns">
      <NumberField
        label="May be off by"
        value={(parts as Data).absolute}
        onChange={(absolute) => set({ absolute })}
        hint={hint}
        path={["tolerance"]}
      />
      <NumberField
        label="Or by this share"
        value={(parts as Data).relative}
        onChange={(relative) => set({ relative })}
        hint="0.01 is one per cent"
      />
    </div>
  );
}

function FigureChoice({
  value,
  figures,
  none,
  onChange,
}: {
  readonly value: unknown;
  readonly figures: readonly Figure[];
  readonly none?: string;
  readonly onChange: (value: unknown) => void;
}) {
  return (
    <ChoiceField
      label="Figure"
      value={value}
      options={figures.map((figure) => ({
        value: figure.id,
        label: figure.title ? `${figure.id}: ${figure.title}` : figure.id,
      }))}
      {...(none === undefined ? {} : { none })}
      hint="A figure of this lesson"
      onChange={onChange}
      path={["figure"]}
    />
  );
}

/** Values for the parameters of a figure. One that is left alone keeps the author's value. */
export function Settings({
  figure,
  value,
  onChange,
  label,
}: {
  readonly figure: Figure | undefined;
  readonly value: unknown;
  readonly onChange: (value: Data) => void;
  readonly label: string;
}) {
  const settings = data(value);
  const parameters = list(figure?.parameters);
  return (
    <fieldset className="studio-list">
      <legend>{label}</legend>
      {parameters.length ? (
        <div className="form-columns">
          {parameters.map((parameter) => {
            const id = String(parameter.id);
            const set = (next: unknown) =>
              onChange(patched(settings, { [id]: next }));
            const name = `${id}: ${String(parameter.label)}`;
            return parameter.type === "boolean" ||
              parameter.type === "choice" ? (
              <ChoiceField
                key={id}
                label={name}
                value={settings[id]}
                none="As the figure starts"
                options={
                  parameter.type === "boolean"
                    ? ["true", "false"]
                    : list(parameter.choices).map((choice) => ({
                        value: Number(choice.value),
                        label: String(choice.label),
                      }))
                }
                onChange={(next) =>
                  set(
                    parameter.type === "boolean" && next !== undefined
                      ? next === "true"
                      : next,
                  )
                }
              />
            ) : (
              <NumberField
                key={id}
                label={name}
                hint={`${String(parameter.minimum)} to ${String(parameter.maximum)}; starts at ${String(parameter.value)}`}
                value={settings[id]}
                onChange={set}
              />
            );
          })}
        </div>
      ) : (
        <p className="studio-hint">This figure has no parameters to set.</p>
      )}
    </fieldset>
  );
}

function TypicalErrors({
  question,
  onChange,
}: {
  readonly question: Question;
  readonly onChange: (patch: Data) => void;
}) {
  const matrix = question.type === "matrix";
  return (
    <ListEditor
      title="Typical errors"
      hint="A wrong answer that looks like one of these gets your words about it. The score stays the same."
      items={list(question.feedback_cases)}
      path={["feedback_cases"]}
      onChange={(feedback_cases) => onChange({ feedback_cases })}
      make={() => ({
        answer: matrix
          ? (question.answer as unknown[][]).map((row) => row.map(() => 0))
          : question.type === "short_answer"
            ? "wrong word"
            : question.type === "numeric"
              ? Number(question.answer ?? 0) + 1
              : `${String(question.answer)} + 1`,
        feedback: "Say what went wrong.",
      })}
      addLabel="Add an error"
      summary={(item) =>
        `${JSON.stringify(item.answer)} → ${String(item.feedback)}`
      }
    >
      {(item, change, index) => (
        <>
          {matrix ? (
            <RowsField
              label="The wrong answer"
              hint="One row on a line, entries separated by commas"
              value={item.answer}
              onChange={(answer) => change({ answer })}
              path={["feedback_cases", index, "answer"]}
            />
          ) : question.type === "short_answer" ? (
            <TextField
              required
              label="The wrong answer"
              value={item.answer}
              onChange={(answer) => change({ answer })}
              path={["feedback_cases", index, "answer"]}
            />
          ) : (
            <ExpressionField
              label="The wrong answer"
              value={item.answer}
              onChange={(answer) => change({ answer })}
              path={["feedback_cases", index, "answer"]}
            />
          )}
          <TextField
            required
            rows={2}
            label="What the learner reads"
            value={item.feedback}
            onChange={(feedback) => change({ feedback })}
            path={["feedback_cases", index, "feedback"]}
          />
        </>
      )}
    </ListEditor>
  );
}

/** The fields that belong to the type of a question of MCF 1.2. */
export function CandidateFields({
  question,
  figures,
  onChange,
}: {
  readonly question: Question;
  readonly figures: readonly Figure[];
  readonly onChange: (patch: Data) => void;
}) {
  const figure = figures.find((item) => item.id === question.figure);
  const cases = withCases.includes(question.type) ? (
    <TypicalErrors question={question} onChange={onChange} />
  ) : null;
  switch (question.type) {
    case "expression":
      return (
        <>
          <ExpressionField
            label="Answer"
            hint="Any formula with the same values is right, however it is written."
            value={question.answer}
            onChange={(answer) => onChange({ answer: answer ?? "" })}
            path={["answer"]}
          />
          <ListEditor
            title="Variables"
            hint="An answer is compared at points between these limits. Choose them where the answer is defined."
            items={list(question.variables)}
            path={["variables"]}
            onChange={(variables) => onChange({ variables })}
            make={() => ({ id: "x", minimum: -5, maximum: 5 })}
            addLabel="Add a variable"
            summary={(item) =>
              `${String(item.id)} from ${String(item.minimum)} to ${String(item.maximum)}`
            }
          >
            {(item, change, index) => (
              <>
                <div className="form-columns">
                  <TextField
                    required
                    label="Name"
                    value={item.id}
                    onChange={(id) => change({ id })}
                    path={["variables", index, "id"]}
                  />
                  <NumberField
                    label="From"
                    value={item.minimum}
                    onChange={(minimum) => change({ minimum })}
                    path={["variables", index, "minimum"]}
                  />
                  <NumberField
                    label="To"
                    value={item.maximum}
                    onChange={(maximum) => change({ maximum })}
                    path={["variables", index, "maximum"]}
                  />
                </div>
                <CheckField
                  label="Whole numbers only"
                  value={item.integer}
                  onChange={(integer) => change({ integer })}
                />
              </>
            )}
          </ListEditor>
          <CheckField
            label="Any constant may be added, as in an antiderivative"
            value={question.equivalence === "constant"}
            onChange={(on) =>
              onChange({ equivalence: on ? "constant" : undefined })
            }
          />
          <Tolerance
            value={question.tolerance}
            hint="Left out: rounding only"
            onChange={(tolerance) => onChange({ tolerance })}
          />
          {cases}
        </>
      );
    case "matrix":
      return (
        <>
          <RowsField
            label="Answer"
            hint="One row on a line, entries separated by commas: numbers or expressions such as 1/sqrt(2)"
            value={question.answer}
            onChange={(answer) => onChange({ answer: answer ?? [[0]] })}
            path={["answer"]}
          />
          <CheckField
            label="Each right entry earns its share"
            value={question.scoring === "partial"}
            onChange={(on) => onChange({ scoring: on ? "partial" : undefined })}
          />
          <div className="form-columns">
            <TupleField
              label="Names of the rows"
              hint="Separated by |, or left out"
              separator="|"
              value={question.row_labels}
              onChange={(row_labels) => onChange({ row_labels })}
              path={["row_labels"]}
            />
            <TupleField
              label="Names of the columns"
              hint="Separated by |, or left out"
              separator="|"
              value={question.column_labels}
              onChange={(column_labels) => onChange({ column_labels })}
              path={["column_labels"]}
            />
          </div>
          <Tolerance
            value={question.tolerance}
            hint="Left out: rounding only"
            onChange={(tolerance) => onChange({ tolerance })}
          />
          {cases}
        </>
      );
    case "manipulative":
      return (
        <>
          <FigureChoice
            value={question.figure}
            figures={figures}
            onChange={(id) => {
              const next = figures.find((item) => item.id === id);
              if (!next) return;
              // Checks and answer are about the parameters of the figure.
              onChange({
                figure: next.id,
                ...(next.parameters?.length ? firstCheck(next) : {}),
              });
            }}
          />
          <ListEditor
            title="Conditions"
            hint="All of them have to hold. In a simulation they are tested at the end of the run."
            items={list(question.checks)}
            minimum={1}
            path={["checks"]}
            onChange={(checks) => onChange({ checks })}
            make={() => ({ expression: "true", feedback: "Not there yet." })}
            addLabel="Add a condition"
            summary={(item) => <code>{String(item.expression)}</code>}
          >
            {(item, change, index) => (
              <>
                <ExpressionField
                  label="Has to hold"
                  hint="Such as abs(a - 2) <= 0.1. It can use whatever the figure’s readouts can."
                  value={item.expression}
                  onChange={(expression) => change({ expression })}
                  path={["checks", index, "expression"]}
                />
                <TextField
                  label="Said while it doesn’t"
                  value={item.feedback}
                  onChange={(feedback) => change({ feedback })}
                  path={["checks", index, "feedback"]}
                />
                {question.scoring === "partial" ? (
                  <NumberField
                    label="Weight"
                    hint="Left out: 1"
                    value={item.weight}
                    onChange={(weight) => change({ weight })}
                  />
                ) : null}
              </>
            )}
          </ListEditor>
          <CheckField
            label="Each condition that holds earns its share"
            value={question.scoring === "partial"}
            onChange={(on) => onChange({ scoring: on ? "partial" : undefined })}
          />
          <Settings
            label="One right answer"
            figure={figure}
            value={question.answer}
            onChange={(answer) => onChange({ answer })}
          />
        </>
      );
    case "observation":
      return (
        <>
          <FigureChoice
            value={question.figure}
            figures={figures}
            none="None: an experiment or a text"
            onChange={(id) =>
              onChange({
                figure: id,
                ...(id === undefined
                  ? {
                      columns: list(question.columns).map((column) =>
                        patched(column, { expression: undefined }),
                      ),
                    }
                  : {}),
              })
            }
          />
          <NumberField
            label="Complete rows needed"
            value={question.minimum_rows}
            hint="Left out: 1"
            onChange={(minimum_rows) => onChange({ minimum_rows })}
            path={["minimum_rows"]}
          />
          <ListEditor
            title="Columns"
            items={list(question.columns)}
            minimum={1}
            path={["columns"]}
            onChange={(columns) => onChange({ columns })}
            make={() => ({
              id: `column-${list(question.columns).length + 1}`,
              label: "New column",
            })}
            addLabel="Add a column"
            summary={(item) => String(item.label)}
          >
            {(item, change, index) => (
              <div className="form-columns">
                <TextField
                  required
                  label="Id"
                  value={item.id}
                  onChange={(id) => change({ id })}
                  path={["columns", index, "id"]}
                />
                <TextField
                  required
                  label="Heading"
                  value={item.label}
                  onChange={(label) => change({ label })}
                  path={["columns", index, "label"]}
                />
                <ChoiceField
                  label="Holds"
                  value={item.type}
                  options={["text"]}
                  none="a number"
                  onChange={(type) =>
                    change({ type, ...(type ? { expression: undefined } : {}) })
                  }
                />
                {item.type === "text" ? null : (
                  <TextField
                    label="Unit"
                    value={item.unit}
                    onChange={(unit) => change({ unit })}
                  />
                )}
                {figure && item.type !== "text" ? (
                  <ExpressionField
                    label="Filled in from the figure"
                    hint="Such as the name of a readout. Left out: by hand"
                    value={item.expression}
                    onChange={(expression) => change({ expression })}
                    path={["columns", index, "expression"]}
                  />
                ) : null}
              </div>
            )}
          </ListEditor>
        </>
      );
    case "code":
      return (
        <>
          <div className="form-columns">
            <TextField
              required
              label="Language"
              value={question.language}
              onChange={(language) => onChange({ language })}
              path={["language"]}
            />
            <ChoiceField
              label="Done when"
              value={question.evaluation}
              options={[
                { value: "manual", label: "someone has looked at it" },
                {
                  value: "completion",
                  label: "the given code has been changed",
                },
              ]}
              onChange={(evaluation) => onChange({ evaluation })}
            />
          </div>
          <TextField
            code
            rows={6}
            label="Given code"
            hint="Theoria never runs code. It is a text to work on."
            value={question.starter}
            onChange={(starter) => onChange({ starter })}
            path={["starter"]}
          />
          <TextField
            code
            rows={6}
            label="A solution, shown afterwards"
            value={question.solution}
            onChange={(solution) => onChange({ solution })}
            path={["solution"]}
          />
          <ListEditor
            title="Examples to check by hand"
            items={list(question.tests)}
            path={["tests"]}
            onChange={(tests) => onChange({ tests })}
            make={() => ({ input: "", expected: "" })}
            addLabel="Add an example"
            summary={(item) =>
              `${String(item.input ?? "")} → ${String(item.expected)}`
            }
          >
            {(item, change, index) => (
              <>
                <TextField
                  code
                  rows={2}
                  label="Input"
                  value={item.input}
                  onChange={(input) => change({ input })}
                />
                <TextField
                  code
                  required
                  rows={2}
                  label="Expected"
                  value={item.expected}
                  onChange={(expected) => change({ expected })}
                  path={["tests", index, "expected"]}
                />
                <TextField
                  label="What it shows"
                  value={item.description}
                  onChange={(description) => change({ description })}
                />
              </>
            )}
          </ListEditor>
        </>
      );
    default:
      return (
        <>
          <FigureChoice
            value={question.figure}
            figures={figures}
            none="None"
            onChange={(id) => onChange({ figure: id })}
          />
          {cases}
        </>
      );
  }
}

export { isCandidateType };
