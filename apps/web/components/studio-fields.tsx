"use client";

/** The small controls that the forms for figures, worked examples and questions are made of. */
import { sameContent } from "@theoria/reader";
import { Button } from "@theoria/ui";
import {
  createContext,
  useContext,
  useId,
  useState,
  type ReactNode,
} from "react";

export type Data = Readonly<Record<string, unknown>>;
export type Path = readonly (string | number)[];

export interface FieldProblem {
  readonly path: Path;
  readonly message: string;
}

/** What is wrong with the thing being edited, by where it is wrong. */
export const ProblemContext = createContext<readonly FieldProblem[]>([]);

const startsWith = (path: Path, start: Path): boolean =>
  start.every((part, index) => path[index] === part);

const useProblems = (path: Path | undefined) =>
  useContext(ProblemContext).filter(
    (problem) => path && startsWith(problem.path, path),
  );

function Shell({
  label,
  hint,
  path,
  wide,
  children,
}: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly path?: Path | undefined;
  readonly wide?: boolean;
  readonly children: (attributes: {
    readonly "aria-invalid": boolean | undefined;
    readonly "aria-labelledby": string;
    readonly "aria-describedby": string | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const problems = useProblems(path);
  return (
    <label className={`field${wide ? " field-wide" : ""}`}>
      <span id={`${id}l`}>{label}</span>
      {children({
        // Without the hint, which is the description.
        "aria-labelledby": `${id}l`,
        "aria-invalid": problems.length ? true : undefined,
        "aria-describedby": problems.length || hint ? id : undefined,
      })}
      {problems.length || hint ? (
        <small id={id} className={problems.length ? "field-problem" : ""}>
          {problems.length
            ? problems.map((problem) => problem.message).join(" ")
            : hint}
        </small>
      ) : null}
    </label>
  );
}

/** Nothing: the text can't be read yet, so the value stays as it is. */
const unread = Symbol("unread");

/** Keeps what is typed, such as "0.", while the value behind it is 0. */
function useTyped<T>(
  value: T,
  format: (value: T) => string,
  parse: (text: string) => T | typeof unread,
  onChange: (value: T) => void,
): readonly [string, (text: string) => void] {
  const [typed, setTyped] = useState<{
    readonly text: string;
    readonly value: T;
  }>();
  return [
    typed && sameContent(typed.value, value) ? typed.text : format(value),
    (text) => {
      const parsed = parse(text);
      const next = parsed === unread ? value : parsed;
      setTyped({ text, value: next });
      if (!sameContent(next, value)) onChange(next);
    },
  ];
}

interface FieldProps<T> {
  readonly label: string;
  readonly value: T;
  readonly onChange: (value: T | undefined) => void;
  readonly hint?: ReactNode;
  readonly path?: Path | undefined;
  readonly placeholder?: string | undefined;
  readonly required?: boolean;
}

/** Text. Left empty, the field is left out. */
export function TextField({
  label,
  value,
  onChange,
  hint,
  path,
  placeholder,
  required,
  rows,
  code,
}: FieldProps<unknown> & {
  /** More than one line. */
  readonly rows?: number;
  readonly code?: boolean;
}) {
  const shared = {
    value: typeof value === "string" ? value : value ? String(value) : "",
    placeholder,
    required,
    className: code ? "field-code" : undefined,
    spellCheck: !code,
    onChange: (event: { readonly target: { readonly value: string } }) =>
      onChange(event.target.value || (required ? "" : undefined)),
  };
  return (
    <Shell label={label} hint={hint} path={path} wide={Boolean(rows)}>
      {(attributes) =>
        rows ? (
          <textarea rows={rows} {...shared} {...attributes} />
        ) : (
          <input {...shared} {...attributes} />
        )
      }
    </Shell>
  );
}

/** A name that other parts of the lesson use. It changes once it is typed, not with every letter. */
export function IdField({
  label,
  value,
  onChange,
  hint,
  path,
}: FieldProps<string>) {
  const [typed, setTyped] = useState<string>();
  const commit = () => {
    const next = typed?.trim();
    setTyped(undefined);
    if (next && next !== value) onChange(next);
  };
  return (
    <Shell label={label} hint={hint} path={path}>
      {(attributes) => (
        <input
          className="field-code"
          spellCheck={false}
          value={typed ?? value}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
          }}
          {...attributes}
        />
      )}
    </Shell>
  );
}

const plainNumber = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;

export const readExpression = (text: string): string | number | undefined => {
  const trimmed = text.trim();
  return !trimmed
    ? undefined
    : plainNumber.test(trimmed)
      ? Number(trimmed)
      : trimmed === "true" || trimmed === "false"
        ? trimmed
        : text;
};

const showValue = (value: unknown): string =>
  value === undefined || value === null ? "" : String(value);

/** An expression, or a number written as one. */
export function ExpressionField({
  label,
  value,
  onChange,
  hint,
  path,
  placeholder,
}: FieldProps<unknown>) {
  const [text, type] = useTyped<unknown>(
    value,
    showValue,
    readExpression,
    onChange,
  );
  return (
    <Shell label={label} hint={hint} path={path}>
      {(attributes) => (
        <input
          className="field-code"
          value={text}
          placeholder={placeholder}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onChange={(event) => type(event.target.value)}
          {...attributes}
        />
      )}
    </Shell>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  hint,
  path,
  placeholder,
}: FieldProps<unknown>) {
  const [text, type] = useTyped<unknown>(
    value,
    showValue,
    (entered) =>
      !entered.trim()
        ? undefined
        : Number.isFinite(Number(entered))
          ? Number(entered)
          : unread,
    onChange,
  );
  return (
    <Shell label={label} hint={hint} path={path}>
      {(attributes) => (
        <input
          inputMode="decimal"
          value={text}
          placeholder={placeholder}
          onChange={(event) => type(event.target.value)}
          {...attributes}
        />
      )}
    </Shell>
  );
}

export function ChoiceField({
  label,
  value,
  onChange,
  options,
  hint,
  path,
  none,
}: FieldProps<unknown> & {
  readonly options: readonly (
    | string
    | number
    | { readonly value: string | number; readonly label: string }
  )[];
  /** What leaving it out means. Without it a choice has to be made. */
  readonly none?: string;
}) {
  const items = options.map((option) =>
    typeof option === "object"
      ? option
      : { value: option, label: String(option).replaceAll("_", " ") },
  );
  return (
    <Shell label={label} hint={hint} path={path}>
      {(attributes) => (
        <select
          value={showValue(value)}
          onChange={(event) =>
            onChange(
              items.find((item) => String(item.value) === event.target.value)
                ?.value,
            )
          }
          {...attributes}
        >
          {none !== undefined ||
          !items.some((item) => String(item.value) === showValue(value)) ? (
            <option value="">{none ?? "Choose…"}</option>
          ) : null}
          {items.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      )}
    </Shell>
  );
}

export function CheckField({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: unknown;
  readonly onChange: (value: boolean | undefined) => void;
}) {
  return (
    <label className="check-field">
      <input
        type="checkbox"
        checked={value === true}
        onChange={(event) => onChange(event.target.checked || undefined)}
      />
      {label}
    </label>
  );
}

/** Splits at commas that are not inside parentheses: "min(a, b), 2" has two parts. */
export function splitParts(text: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const character of text) {
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (character === "," && depth <= 0) parts.push("");
    else parts[parts.length - 1] += character;
  }
  return parts.map((part) => part.trim());
}

/** An entry that reads as it did stays what it was: "1837" as text doesn't become a number. */
const keep = (
  before: unknown,
  part: string,
  read: (part: string) => unknown,
) =>
  before !== undefined && before !== null && String(before) === part
    ? before
    : read(part);

const entry = (part: string): unknown => readExpression(part) ?? "";

/** Expressions are separated by commas. Texts can hold one, so theirs are separated by bars. */
type Separator = "," | "|";
const split = (text: string, separator: Separator): string[] =>
  separator === ","
    ? splitParts(text)
    : text.split("|").map((part) => part.trim());
const join = (parts: readonly unknown[], separator: Separator): string =>
  parts.map((part) => part ?? "").join(separator === "," ? ", " : " | ");

/** A point, a range or another short list of expressions, separated by commas. */
export function TupleField({
  label,
  value,
  onChange,
  hint,
  path,
  placeholder,
  separator = ",",
}: FieldProps<unknown> & { readonly separator?: Separator }) {
  const [text, type] = useTyped<unknown>(
    value,
    (all) => (Array.isArray(all) ? join(all, separator) : ""),
    (entered) =>
      entered.trim()
        ? split(entered, separator).map((part, index) =>
            keep(Array.isArray(value) ? value[index] : undefined, part, entry),
          )
        : undefined,
    onChange,
  );
  return (
    <Shell label={label} hint={hint} path={path}>
      {(attributes) => (
        <input
          className="field-code"
          value={text}
          placeholder={placeholder}
          spellCheck={false}
          onChange={(event) => type(event.target.value)}
          {...attributes}
        />
      )}
    </Shell>
  );
}

/** Rows of values, one on a line: points, the rows of a table, the entries of a matrix. */
export function RowsField({
  label,
  value,
  onChange,
  hint,
  path,
  rows = 5,
  read = entry,
  separator = ",",
}: FieldProps<unknown> & {
  readonly rows?: number;
  readonly read?: (part: string) => unknown;
  readonly separator?: Separator;
}) {
  const [text, type] = useTyped<unknown>(
    value,
    (all) =>
      Array.isArray(all)
        ? (all as unknown[][]).map((row) => join(row, separator)).join("\n")
        : "",
    (entered) =>
      entered.trim()
        ? entered
            .split("\n")
            .filter((line) => line.trim())
            .map((line, row) =>
              split(line, separator).map((part, column) =>
                keep(
                  (value as unknown[][] | undefined)?.[row]?.[column],
                  part,
                  read,
                ),
              ),
            )
        : undefined,
    onChange,
  );
  return (
    <Shell label={label} hint={hint} path={path} wide>
      {(attributes) => (
        <textarea
          rows={rows}
          className="field-code"
          value={text}
          spellCheck={false}
          onChange={(event) => type(event.target.value)}
          {...attributes}
        />
      )}
    </Shell>
  );
}

/** Names separated by commas. */
export function NamesField(props: FieldProps<unknown>) {
  return <TupleField {...props} />;
}

/** A changed copy. A value of `undefined` takes the field out. */
export const patched = <T extends object>(value: T, patch: Data): T => {
  const next = { ...value } as Record<string, unknown>;
  for (const [key, item] of Object.entries(patch))
    if (item === undefined) delete next[key];
    else next[key] = item;
  return next as T;
};

/** A list whose entries can be added, moved and removed. Each one folds. */
export function ListEditor({
  title,
  hint,
  items,
  onChange,
  summary,
  make,
  addLabel = "Add",
  path,
  minimum = 0,
  children,
}: {
  readonly title: string;
  readonly hint?: ReactNode;
  readonly items: readonly Data[];
  /** Without any entry the list itself is left out. */
  readonly onChange: (items: readonly Data[] | undefined) => void;
  readonly summary: (item: Data, index: number) => ReactNode;
  /** One button for each kind of entry. */
  readonly make: Readonly<Record<string, () => Data>> | (() => Data);
  readonly addLabel?: string;
  readonly path: Path;
  readonly minimum?: number;
  readonly children: (
    item: Data,
    set: (patch: Data) => void,
    index: number,
  ) => ReactNode;
}) {
  const problems = useProblems(path);
  const [added, setAdded] = useState<number>();
  const kinds = typeof make === "function" ? undefined : Object.keys(make);
  const change = (next: readonly Data[]) =>
    onChange(next.length ? next : undefined);
  const move = (index: number, to: number) => {
    const next = [...items];
    next.splice(to, 0, ...next.splice(index, 1));
    change(next);
  };
  const add = (item: Data) => {
    setAdded(items.length);
    change([...items, item]);
  };
  return (
    <fieldset className="studio-list">
      <legend>{title}</legend>
      {hint ? <p className="studio-hint">{hint}</p> : null}
      {items.map((item, index) => {
        const wrong = problems.some((problem) =>
          startsWith(problem.path, [...path, index]),
        );
        return (
          <details
            key={index}
            className="studio-entry"
            open={added === index || undefined}
          >
            <summary>
              <span>{summary(item, index)}</span>
              {wrong ? <em className="field-problem">Needs a look</em> : null}
            </summary>
            <div className="studio-entry-body">
              {children(
                item,
                (patch) =>
                  change(
                    items.map((other, at) =>
                      at === index ? patched(other, patch) : other,
                    ),
                  ),
                index,
              )}
              <div className="studio-inline-actions">
                <Button
                  className="button-secondary"
                  disabled={index === 0}
                  aria-label={`Move ${title} ${index + 1} up`}
                  onClick={() => move(index, index - 1)}
                >
                  ↑
                </Button>
                <Button
                  className="button-secondary"
                  disabled={index === items.length - 1}
                  aria-label={`Move ${title} ${index + 1} down`}
                  onClick={() => move(index, index + 1)}
                >
                  ↓
                </Button>
                <Button
                  className="button-danger"
                  disabled={items.length <= minimum}
                  onClick={() => {
                    setAdded(undefined);
                    change(items.filter((_, at) => at !== index));
                  }}
                >
                  Remove
                </Button>
              </div>
            </div>
          </details>
        );
      })}
      {kinds ? (
        <label className="studio-add">
          <span className="sr-only">
            {addLabel}: {title}
          </span>
          <select
            value=""
            onChange={(event) => {
              const kind = event.target.value;
              if (kind) add((make as Record<string, () => Data>)[kind]!());
            }}
          >
            <option value="">+ {addLabel}…</option>
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {kind.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <Button
          className="button-secondary"
          onClick={() => add((make as () => Data)())}
        >
          + {addLabel}
        </Button>
      )}
    </fieldset>
  );
}

export const list = (value: unknown): readonly Data[] =>
  Array.isArray(value) ? (value as readonly Data[]) : [];
export const data = (value: unknown): Data =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Data)
    : {};
