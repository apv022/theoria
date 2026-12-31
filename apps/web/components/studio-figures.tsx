"use client";

/**
 * The panel of the Studio for figures and worked examples of MCF 1.2: a gallery to start from, a
 * form, the source, and the thing itself to try out. It is loaded when it is opened.
 */
import {
  addBlock,
  authoringLessons,
  blockId,
  blockSource,
  blocksOf,
  figuresOf,
  figureTemplates,
  figureUses,
  fileText,
  lineOf,
  locateBlock,
  moveBlock,
  newSteps,
  pathAt,
  questionIds,
  readBlockSource,
  removeBlock,
  updateBlock,
  type AuthoringPackage,
  type Figure,
  type FigureOrSteps,
  type Steps,
} from "@theoria/authoring";
import { sameContent } from "@theoria/reader";
import type { PackageDraft } from "@theoria/package-model";
import { Button } from "@theoria/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { ProblemContext, type FieldProblem } from "./studio-fields";
import { DraftFilesContext, FigureForm } from "./studio-figure-form";
import { StepsForm } from "./studio-steps-form";
import { StudioTryout } from "./studio-tryout";

/** "views[0].marks[1].y" as a path. */
const readPath = (text: string): (string | number)[] =>
  [...text.matchAll(/\[(\d+)\]|[^.[\]]+/g)].map((part) =>
    part[1] === undefined ? part[0] : Number(part[1]),
  );

/** What the last check found in one figure or worked example, by the entry it is about. */
function problemsOf(
  draft: PackageDraft,
  block: FigureOrSteps,
): readonly FieldProblem[] {
  const id = blockId(block);
  return draft.validation.diagnostics.flatMap((item) => {
    const file = draft.sourceFiles.find(({ path }) => path === item.file);
    if (!item.line || file?.kind !== "text") return [];
    const place = locateBlock(fileText(file), block.kind, id);
    const line = place && item.line - place.line + 1;
    if (!place || line! < 1 || line! > place.source.split("\n").length)
      return [];
    const named = /^((?:[a-z_]+|\[\d+\])(?:\.[\w-]+|\[\d+\])*): /i.exec(
      item.message,
    );
    return [
      {
        path: named
          ? readPath(named[1]!)
          : pathAt(place.source, line!, item.column ?? 1),
        message: named ? item.message.slice(named[0].length) : item.message,
      },
    ];
  });
}

const showPath = (path: FieldProblem["path"]): string =>
  path
    .map((part) => (typeof part === "number" ? `[${part}]` : `.${part}`))
    .join("")
    .replace(/^\./, "");

function SourceForm({
  value,
  problems,
  onChange,
}: {
  readonly value: Figure | Steps;
  readonly problems: readonly FieldProblem[];
  readonly onChange: (value: Record<string, unknown>) => void;
}) {
  const [typed, setTyped] = useState<string>();
  const area = useRef<HTMLTextAreaElement>(null);
  const read = typed === undefined ? undefined : readBlockSource(typed);
  // What was typed stays as typed, until the figure is changed elsewhere.
  const kept =
    read && (!("value" in read) || sameContent(read.value, value))
      ? typed
      : undefined;
  const source = kept ?? blockSource(value);
  const wrong = kept !== undefined && read && "message" in read ? read : null;
  const go = (line: number) => {
    const lines = source.split("\n");
    const start =
      lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    area.current?.focus();
    area.current?.setSelectionRange(
      start,
      start + (lines[line - 1]?.length ?? 0),
    );
  };
  const notes = wrong
    ? [{ line: wrong.line, message: wrong.message }]
    : problems.map((problem) => ({
        line: lineOf(source, problem.path),
        message: problem.message,
      }));
  return (
    <div className="studio-source">
      <label className="field field-wide">
        <span>Source (YAML)</span>
        <textarea
          ref={area}
          className="field-code"
          wrap="off"
          spellCheck={false}
          rows={Math.min(32, source.split("\n").length + 2)}
          value={source}
          aria-invalid={notes.length ? true : undefined}
          onChange={(event) => {
            const text = event.target.value;
            setTyped(text);
            const next = readBlockSource(text);
            if ("value" in next) onChange(next.value);
          }}
        />
        <small>
          {wrong
            ? "It can’t be read yet, so the last version that could is kept."
            : "What stands in the lesson file. Changes here and in the form are the same."}
        </small>
      </label>
      {notes.length ? (
        <ul className="studio-problems">
          {notes.map((note, index) => (
            <li key={index}>
              <button type="button" onClick={() => go(note.line)}>
                Line {note.line}
              </button>{" "}
              {note.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const nameOf = (block: FigureOrSteps): string =>
  (block.kind === "figure" ? block.figure.title : block.steps.title) ||
  blockId(block);

export default function StudioFigures({
  draft,
  pkg,
  lessonId,
  activityId,
  onChange,
  onSelect,
}: {
  readonly draft: PackageDraft;
  readonly pkg: AuthoringPackage;
  readonly lessonId: string;
  readonly activityId: string | undefined;
  readonly onChange: (
    pkg: AuthoringPackage,
    label: string,
    selection?: { blockId?: string },
  ) => void;
  readonly onSelect: (id: string) => void;
}) {
  const [mode, setMode] = useState<"form" | "source">("form");
  const [gallery, setGallery] = useState(false);
  const [message, setMessage] = useState<string>();
  const lesson = authoringLessons(pkg).find((item) => item.id === lessonId);
  const blocks = blocksOf(lesson);
  const figures = figuresOf(lesson);
  const current =
    blocks.find(
      ({ block }) => blockId(block) === draft.editor.selectedBlockId,
    ) ?? blocks[0];
  const block = current?.block;
  const id = block && blockId(block);
  const files = useMemo(() => {
    const paths = (pattern: RegExp) =>
      draft.sourceFiles
        .map((file) => file.path)
        .filter((path) => pattern.test(path));
    return {
      images: paths(/\.(?:avif|gif|jpe?g|png|svg|webp)$/i),
      tables: paths(/\.csv$/i),
    };
  }, [draft.sourceFiles]);
  // What the last check said stays until the next one is done, so that nothing jumps while typing.
  const found = useMemo(
    () =>
      draft.validation.state === "unchecked"
        ? undefined
        : { id, problems: block ? problemsOf(draft, block) : [] },
    [block, draft, id],
  );
  const [last, setLast] = useState(found);
  if (found && found !== last) setLast(found);
  const problems = last?.id === id ? (last?.problems ?? []) : [];
  useEffect(() => setMessage(undefined), [id, lessonId]);
  if (!lesson) return <p>Add a lesson first.</p>;
  const target = activityId ?? lesson.activities[0]?.id;

  const attempt = (change: () => void) => {
    try {
      change();
      setMessage(undefined);
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : "That didn’t work.",
      );
    }
  };
  const add = (made: FigureOrSteps) =>
    attempt(() => {
      const added = addBlock(pkg, lesson.id, target!, made);
      onChange(
        added.package,
        made.kind === "figure" ? "Add figure" : "Add worked example",
        { blockId: added.blockId },
      );
      setGallery(false);
    });
  const update = (next: FigureOrSteps) =>
    attempt(() => {
      const name = blockId(next);
      if (typeof name !== "string" || !name)
        throw new Error("It needs an id. The last version is kept.");
      onChange(
        updateBlock(pkg, lesson.id, id!, next),
        next.kind === "figure" ? "Edit figure" : "Edit worked example",
        { blockId: name },
      );
    });
  const setValue = (value: unknown) =>
    update(
      block!.kind === "figure"
        ? { kind: "figure", figure: value as Figure }
        : { kind: "steps", steps: value as Steps },
    );
  const choosing = gallery || !blocks.length;
  return (
    <DraftFilesContext.Provider value={files}>
      <section className="studio-form studio-figures-head">
        <header>
          <p className="section-label">Figures and worked examples</p>
          <h2>{lesson.title}</h2>
        </header>
        {blocks.length ? (
          <nav className="studio-tabs" aria-label="Figures of this lesson">
            {blocks.map(({ block: item, activityId: owner }) => (
              <button
                key={blockId(item)}
                type="button"
                aria-current={
                  !choosing && blockId(item) === id ? "true" : undefined
                }
                onClick={() => {
                  setGallery(false);
                  onSelect(blockId(item));
                }}
              >
                {nameOf(item)}
                <small>
                  {item.kind === "figure" ? "Figure" : "Worked example"} in{" "}
                  {lesson.activities.find((activity) => activity.id === owner)
                    ?.title ?? owner}
                </small>
              </button>
            ))}
          </nav>
        ) : null}
        <div className="studio-inline-actions">
          <Button
            aria-expanded={choosing}
            disabled={!target}
            onClick={() => setGallery(!gallery)}
          >
            Add a figure
          </Button>
          <Button
            className="button-secondary"
            disabled={!target}
            onClick={() => add(newSteps())}
          >
            Add a worked example
          </Button>
        </div>
        {message ? (
          <p className="field-problem" role="alert">
            {message}
          </p>
        ) : null}
        {!target ? (
          <p>This lesson has no activity yet. Add one under Content first.</p>
        ) : choosing ? (
          <>
            <p className="studio-hint">
              Start from one of these and make it yours. It goes to the end of “
              {lesson.activities.find((activity) => activity.id === target)
                ?.title ?? target}
              ”. Everything in it can be changed.
            </p>
            <ul className="studio-gallery">
              {figureTemplates.map((template) => (
                <li key={template.name}>
                  <button
                    type="button"
                    onClick={() =>
                      add({ kind: "figure", figure: template.figure })
                    }
                  >
                    <strong>{template.name}</strong>
                    <span>{template.about}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
      {block && !choosing ? (
        <div className="studio-figure-editor">
          <section
            className="studio-form"
            aria-label={`Edit ${nameOf(block)}`}
            key={`${lesson.id} ${block.kind}`}
          >
            <div className="studio-inline-actions">
              <div
                role="group"
                aria-label="How to edit"
                className="studio-switch"
              >
                {(["form", "source"] as const).map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={mode === name}
                    onClick={() => setMode(name)}
                  >
                    {name === "form" ? "Form" : "Source"}
                  </button>
                ))}
              </div>
              <Button
                className="button-secondary"
                aria-label="Move up in the text"
                onClick={() =>
                  onChange(moveBlock(pkg, lesson.id, id!, -1), "Move figure")
                }
              >
                ↑
              </Button>
              <Button
                className="button-secondary"
                aria-label="Move down in the text"
                onClick={() =>
                  onChange(moveBlock(pkg, lesson.id, id!, 1), "Move figure")
                }
              >
                ↓
              </Button>
              <Button
                className="button-danger"
                onClick={() =>
                  attempt(() => {
                    const next = removeBlock(pkg, lesson.id, id!);
                    if (confirm(`Delete “${nameOf(block)}”?`))
                      onChange(next, "Delete figure");
                  })
                }
              >
                Delete
              </Button>
            </div>
            {problems.length && mode === "form" ? (
              <ul className="studio-problems" role="status">
                {problems.map((problem, index) => (
                  <li key={index}>
                    {problem.path.length ? (
                      <code>{showPath(problem.path)}</code>
                    ) : null}{" "}
                    {problem.message}
                  </li>
                ))}
              </ul>
            ) : null}
            <ProblemContext.Provider value={problems}>
              {mode === "source" ? (
                <SourceForm
                  key={id}
                  value={block.kind === "figure" ? block.figure : block.steps}
                  problems={problems}
                  onChange={setValue}
                />
              ) : block.kind === "figure" ? (
                <FigureForm figure={block.figure} onChange={setValue} />
              ) : (
                <StepsForm
                  steps={block.steps}
                  questions={questionIds(lesson)}
                  figures={figures}
                  onChange={setValue}
                />
              )}
            </ProblemContext.Provider>
          </section>
          <section className="studio-tryout" aria-label="Try it">
            <p className="section-label">As the learner sees it</p>
            <StudioTryout
              draft={draft}
              pkg={pkg}
              lessonId={lesson.id}
              part={{ kind: block.kind, id: id! }}
            />
            {block.kind === "figure" ? (
              <p className="studio-hint">
                {figureUses(lesson, block.figure.id).length
                  ? `Used by ${figureUses(lesson, block.figure.id).join(", ")}.`
                  : "No question uses this figure yet. Questions can: see “manipulative” and “observation” there."}
              </p>
            ) : null}
          </section>
        </div>
      ) : null}
    </DraftFilesContext.Provider>
  );
}
