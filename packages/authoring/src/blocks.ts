/** Figures and worked examples of MCF 1.2 in a draft. */
import type { ReaderPackage } from "@theoria/mcf-browser";
import { mcfCandidate } from "@theoria/package-model";
import type { Activity, Question } from "mcf-npm/model";
import {
  Document,
  isCollection,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parse,
  parseDocument,
  Scalar,
  visit,
} from "yaml";
import {
  authoringLessons,
  uniqueId,
  updateActivity,
  updateLesson,
  type AuthoringLesson,
} from "./index";

export type Block = NonNullable<Activity["blocks"]>[number];
export type Figure = Extract<Block, { kind: "figure" }>["figure"];
export type Steps = Extract<Block, { kind: "steps" }>["steps"];
export type FigureOrSteps = Extract<Block, { kind: "figure" | "steps" }>;

/** Whether a part of an activity is a figure or a worked example. */
const isBlock = (block: Block): block is FigureOrSteps =>
  block.kind === "figure" || block.kind === "steps";
export const blockId = (block: FigureOrSteps): string =>
  block.kind === "figure" ? block.figure.id : block.steps.id;

const sameValue = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * A figure or a worked example as YAML that a person can edit: short entries on one line, text in
 * single quotes, so that TeX needs no escapes, and longer text as a block.
 */
export function blockSource(value: Figure | Steps): string {
  const write = (plain: boolean): string => {
    const document = new Document(value);
    visit(document, {
      Pair: (_key, pair) => {
        if (isScalar(pair.key)) pair.key.type = Scalar.PLAIN;
      },
      Scalar: (key, scalar) => {
        if (key === "key" || typeof scalar.value !== "string") return;
        scalar.type = !plain
          ? Scalar.QUOTE_DOUBLE
          : scalar.value.includes("\n")
            ? Scalar.BLOCK_LITERAL
            : /^[a-z][a-z0-9_-]*$/i.test(scalar.value)
              ? Scalar.PLAIN
              : Scalar.QUOTE_SINGLE;
      },
      Collection: (_key, node, path) => {
        // The mapping itself and its long lists take a line for each entry.
        if (!path.some(isCollection)) return;
        const text = JSON.stringify(node.toJS(document));
        const nested = isMap(node)
          ? node.items.some(
              (pair) =>
                isCollection(pair.value) &&
                pair.value.items.some(
                  (item) => isMap(item) && text.length > 60,
                ),
            )
          : node.items.some(isMap);
        node.flow = text.length <= 110 && !nested && !text.includes("\\n");
      },
    });
    return document
      .toString({ lineWidth: 0, flowCollectionPadding: false })
      .trimEnd();
  };
  const source = write(true);
  // The end of a fence is trimmed, which can take a last line break with it.
  try {
    if (sameValue(parse(source), value)) return source;
  } catch {
    // Written plainly below.
  }
  return write(false);
}

/** Puts source between fences that nothing inside can close. */
export function fenced(
  kind: "question" | "figure" | "steps",
  source: string,
): string {
  const fence = "`".repeat(
    Math.max(
      3,
      ...[...source.matchAll(/^\s*(`{3,})/gm)].map(
        (match) => match[1]!.length + 1,
      ),
    ),
  );
  return `${fence}mcf-${kind}\n${source}\n${fence}`;
}

export type SourceResult =
  | { readonly value: Record<string, unknown> }
  | { readonly message: string; readonly line: number };

/** Reads the YAML of one figure or worked example. What it means is for the parser to say. */
export function readBlockSource(source: string): SourceResult {
  const lines = new LineCounter();
  const document = parseDocument(source, {
    lineCounter: lines,
    prettyErrors: false,
  });
  const error = document.errors[0];
  if (error)
    return { message: error.message, line: lines.linePos(error.pos[0]).line };
  const value: unknown = document.toJS();
  return value && typeof value === "object" && !Array.isArray(value)
    ? { value: value as Record<string, unknown> }
    : { message: "Write one mapping, starting with its id.", line: 1 };
}

export type SourcePath = readonly (string | number)[];

/** Which entry of a figure or worked example stands at a place of its source. */
export function pathAt(
  source: string,
  line: number,
  column: number,
): SourcePath {
  const lines = new LineCounter();
  const document = parseDocument(source, { lineCounter: lines });
  const offset = (lines.lineStarts[line - 1] ?? 0) + column - 1;
  const inside = (start: number | undefined, end: number | undefined) =>
    start !== undefined && end !== undefined && start <= offset && offset < end;
  const walk = (node: unknown, path: SourcePath): SourcePath => {
    if (isMap(node))
      for (const { key, value } of node.items) {
        if (!isScalar(key)) continue;
        const end = (value as { range?: number[] } | null)?.range?.[2];
        if (inside(key.range?.[0], end ?? key.range?.[2]))
          return walk(value, [...path, String(key.value)]);
      }
    if (isSeq(node))
      for (const [index, item] of node.items.entries()) {
        const { range } = item as { range?: number[] };
        if (inside(range?.[0], range?.[2])) return walk(item, [...path, index]);
      }
    return path;
  };
  return walk(document.contents, []);
}

/** The line of a source where an entry stands, or the one that would hold it. */
export function lineOf(source: string, path: SourcePath): number {
  const lines = new LineCounter();
  const document = parseDocument(source, { lineCounter: lines });
  let node: unknown = document.contents;
  let at = 0;
  for (const part of path) {
    if (isMap(node)) {
      const pair = node.items.find(
        ({ key }) => isScalar(key) && String(key.value) === part,
      );
      if (!pair) break;
      at = (pair.key as Scalar).range?.[0] ?? at;
      node = pair.value;
    } else if (isSeq(node) && node.items[Number(part)]) {
      node = node.items[Number(part)];
      at = (node as { range?: number[] }).range?.[0] ?? at;
    } else break;
  }
  return lines.linePos(at).line;
}

/**
 * Where the source of a figure or worked example stands in a lesson file, so that a problem with a
 * line of the file can be shown at the line of the figure.
 */
export function locateBlock(
  text: string,
  kind: "figure" | "steps",
  id: string,
): { readonly line: number; readonly source: string } | undefined {
  const lines = text.split(/\r?\n/);
  for (let at = 0; at < lines.length; at++) {
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(lines[at]!);
    if (!fence) continue;
    let end = at + 1;
    const closing = new RegExp(`^${fence[1]![0]}{${fence[1]!.length},}\\s*$`);
    while (end < lines.length && !closing.test(lines[end]!)) end++;
    const source = lines.slice(at + 1, end).join("\n");
    if (fence[2]!.trim() === `mcf-${kind}`) {
      const found = readBlockSource(source);
      if ("value" in found && found.value.id === id)
        return { line: at + 2, source };
    }
    at = end;
  }
  return undefined;
}

export const blocksOf = (
  lesson: AuthoringLesson | undefined,
): readonly { readonly activityId: string; readonly block: FigureOrSteps }[] =>
  (lesson?.activities ?? []).flatMap((activity) =>
    (activity.blocks ?? [])
      .filter(isBlock)
      .map((block) => ({ activityId: activity.id, block })),
  );

export const figuresOf = (
  lesson: AuthoringLesson | undefined,
): readonly Figure[] =>
  blocksOf(lesson).flatMap(({ block }) =>
    block.kind === "figure" ? [block.figure] : [],
  );

/** Ids of questions count for the whole lesson, and those of the questions in steps as well. */
export const questionIds = (lesson: AuthoringLesson | undefined): string[] =>
  (lesson?.activities ?? []).flatMap((activity) => [
    ...activity.questions.map((question) => question.id),
    ...(activity.blocks ?? []).flatMap((block) =>
      block.kind === "steps"
        ? block.steps.steps.flatMap((step) =>
            step.check ? [step.check.id] : [],
          )
        : [],
    ),
  ]);

const withId = (block: FigureOrSteps, id: string): FigureOrSteps =>
  block.kind === "figure"
    ? { kind: "figure", figure: { ...block.figure, id } }
    : { kind: "steps", steps: { ...block.steps, id } };

const lessonOf = (pkg: ReaderPackage, lessonId: string): AuthoringLesson => {
  const lesson = authoringLessons(pkg).find((item) => item.id === lessonId);
  if (!lesson) throw new Error("Select a lesson first.");
  return lesson;
};

const marker = (block: FigureOrSteps): string =>
  `<div data-mcf-${block.kind}="${blockId(block)}"></div>`;

/** Adds a figure or a worked example at the end of an activity. */
export function addBlock(
  pkg: ReaderPackage,
  lessonId: string,
  activityId: string,
  block: FigureOrSteps,
): { readonly package: ReaderPackage; readonly blockId: string } {
  const lesson = lessonOf(pkg, lessonId);
  const id = uniqueId(
    blockId(block),
    blocksOf(lesson).map((item) => blockId(item.block)),
  );
  const added = withId(structuredClone(block), id);
  return {
    package: updateActivity(pkg, lessonId, activityId, (activity) => ({
      ...activity,
      content: `${activity.content.trimEnd()}\n\n${marker(added)}\n`,
      blocks: [...(activity.blocks ?? []), added],
    })),
    blockId: id,
  };
}

/** Replaces a figure or a worked example. A new id is taken over wherever the old one was used. */
export function updateBlock(
  pkg: ReaderPackage,
  lessonId: string,
  id: string,
  next: FigureOrSteps,
): ReaderPackage {
  const lesson = lessonOf(pkg, lessonId);
  const newId = blockId(next);
  if (
    newId !== id &&
    blocksOf(lesson).some(({ block }) => blockId(block) === newId)
  )
    throw new Error(`This lesson already has a figure or example “${newId}”.`);
  const renamed = <T extends { figure?: unknown }>(value: T): T => {
    if (newId === id || next.kind !== "figure") return value;
    const { figure } = value;
    return figure === id
      ? { ...value, figure: newId }
      : figure &&
          typeof figure === "object" &&
          (figure as { id?: unknown }).id === id
        ? { ...value, figure: { ...figure, id: newId } }
        : value;
  };
  return updateLesson(pkg, lessonId, (value) => ({
    ...value,
    activities: value.activities.map((activity) => ({
      ...activity,
      content: activity.content.replaceAll(
        `<div data-mcf-${next.kind}="${id}"></div>`,
        marker(next),
      ),
      questions: activity.questions.map(renamed),
      ...(activity.blocks
        ? {
            blocks: activity.blocks.map((block) =>
              isBlock(block) && blockId(block) === id
                ? next
                : block.kind === "steps"
                  ? {
                      kind: "steps" as const,
                      steps: {
                        ...block.steps,
                        steps: block.steps.steps.map((step) => ({
                          ...renamed(step),
                          ...(step.check ? { check: renamed(step.check) } : {}),
                        })),
                      },
                    }
                  : block,
            ),
          }
        : {}),
    })),
  }));
}

/**
 * A copy of an activity for the same lesson. Ids of questions, figures and worked examples count for
 * the whole lesson, so the copy gets its own, and its questions use its own figures.
 */
export function withFreshIds(
  lesson: AuthoringLesson,
  copy: AuthoringLesson["activities"][number],
): AuthoringLesson["activities"][number] {
  const blocks = blocksOf(lesson).map(({ block }) => blockId(block));
  let { content } = copy;
  const figures = new Map<string, string>();
  const rename = (kind: string, id: string, taken: string[]): string => {
    const next = uniqueId(`${id}-copy`, taken);
    taken.push(next);
    content = content.replaceAll(
      `<div data-mcf-${kind}="${id}"></div>`,
      `<div data-mcf-${kind}="${next}"></div>`,
    );
    return next;
  };
  const taken = questionIds(lesson);
  const fresh = (copy.blocks ?? []).map((block) => {
    if (!isBlock(block)) return block;
    const id = blockId(block);
    const next = rename(block.kind, id, blocks);
    if (block.kind === "figure") figures.set(id, next);
    return withId(block, next);
  });
  const own = <T extends { figure?: string }>(question: T): T =>
    question.figure && figures.has(question.figure)
      ? { ...question, figure: figures.get(question.figure)! }
      : question;
  const renamed = copy.questions.map((question) =>
    own({ ...question, id: rename("question", question.id, taken) }),
  );
  return {
    ...copy,
    questions: renamed,
    content,
    ...(copy.blocks
      ? {
          blocks: fresh.map((block) =>
            block.kind !== "steps"
              ? block
              : {
                  ...block,
                  steps: {
                    ...block.steps,
                    steps: block.steps.steps.map((step) => ({
                      ...step,
                      ...(step.figure && figures.has(step.figure.id)
                        ? {
                            figure: {
                              ...step.figure,
                              id: figures.get(step.figure.id)!,
                            },
                          }
                        : {}),
                      ...(step.check
                        ? {
                            check: own({
                              ...step.check,
                              id: rename("question", step.check.id, taken),
                            }),
                          }
                        : {}),
                    })),
                  },
                },
          ),
        }
      : {}),
  };
}

/** What in the lesson needs a figure: questions, and steps that show it. */
export function figureUses(
  lesson: AuthoringLesson,
  id: string,
): readonly string[] {
  return lesson.activities.flatMap((activity) => [
    ...activity.questions
      .filter((question) => question.figure === id)
      .map((question) => `question “${question.id}”`),
    ...(activity.blocks ?? []).flatMap((block) =>
      block.kind === "steps" &&
      block.steps.steps.some(
        (step) => step.figure?.id === id || step.check?.figure === id,
      )
        ? [`worked example “${block.steps.id}”`]
        : [],
    ),
  ]);
}

export function removeBlock(
  pkg: ReaderPackage,
  lessonId: string,
  id: string,
): ReaderPackage {
  const uses = figureUses(lessonOf(pkg, lessonId), id);
  if (uses.length)
    throw new Error(
      `First take this figure out of ${uses.join(" and ")}, which ${uses.length > 1 ? "need" : "needs"} it.`,
    );
  return updateLesson(pkg, lessonId, (lesson) => ({
    ...lesson,
    activities: lesson.activities.map((activity) =>
      activity.blocks
        ? {
            ...activity,
            content: activity.content
              .replace(
                new RegExp(
                  `^<div data-mcf-(?:figure|steps)="${id.replaceAll(".", "\\.")}"></div>[ \\t]*\\n?`,
                  "m",
                ),
                "",
              )
              .replace(/\n{4,}/g, "\n\n\n"),
            blocks: activity.blocks.filter(
              (block) => !isBlock(block) || blockId(block) !== id,
            ),
          }
        : activity,
    ),
  }));
}

/** Paragraphs of an activity's text, code fences whole. */
const paragraphs = (content: string): string[] => {
  const parts: string[][] = [[]];
  let fence: string | undefined;
  for (const line of content.split("\n")) {
    const run = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (run && !fence) fence = run;
    else if (run && fence && run[0] === fence[0] && run.length >= fence.length)
      fence = undefined;
    if (!line.trim() && !fence) parts.push([]);
    else parts.at(-1)!.push(line);
  }
  return parts.map((lines) => lines.join("\n")).filter(Boolean);
};

/** Moves a figure or worked example past the paragraph, question or figure before or after it. */
export function moveBlock(
  pkg: ReaderPackage,
  lessonId: string,
  id: string,
  direction: -1 | 1,
): ReaderPackage {
  return updateLesson(pkg, lessonId, (lesson) => ({
    ...lesson,
    activities: lesson.activities.map((activity) => {
      const block = (activity.blocks ?? []).find(
        (item) => isBlock(item) && blockId(item) === id,
      ) as FigureOrSteps | undefined;
      if (!block) return activity;
      const parts = paragraphs(activity.content);
      const at = parts.indexOf(marker(block));
      const to = at + direction;
      if (at < 0 || to < 0 || to >= parts.length) return activity;
      [parts[at], parts[to]] = [parts[to]!, parts[at]!];
      return { ...activity, content: parts.join("\n\n") };
    }),
  }));
}

/** The same course, declared as the 1.2 candidate. Every 1.1 construct means the same there. */
export const upgradeToCandidate = (pkg: ReaderPackage): ReaderPackage =>
  ({ ...structuredClone(pkg), mcf: mcfCandidate }) as ReaderPackage;

/** A first check for a figure, and an answer that passes it while the figure as authored doesn't. */
export function firstCheck(
  figure: Figure,
): Pick<Question, "checks" | "answer"> {
  const parameter = (figure.parameters ?? [])[0];
  if (!parameter)
    throw new Error(
      `The figure “${figure.id}” has no parameter to set. Add one first.`,
    );
  const { id, type, value } = parameter;
  if (type === "boolean")
    return {
      checks: [{ expression: value === true ? `not ${id}` : id }],
      answer: { [id]: value !== true },
    };
  const options =
    type === "choice"
      ? (parameter.choices as { value: number }[]).map((item) => item.value)
      : [parameter.maximum as number, parameter.minimum as number];
  const goal = options.find((option) => option !== value)!;
  return {
    checks: [
      type === "choice"
        ? { expression: `${id} == ${goal}`, feedback: "Try another one." }
        : {
            expression:
              goal > (value as number)
                ? `${id} >= ${goal}`
                : `${id} <= ${goal}`,
            feedback: "Not there yet.",
          },
    ],
    answer: { [id]: goal },
  };
}

export const newSteps = (): FigureOrSteps => ({
  kind: "steps",
  steps: {
    id: "worked-example",
    title: "Worked example",
    introduction: "What is asked, and what is known.",
    steps: [
      {
        id: "first",
        title: "First step",
        content: "Say what you do and why.",
        hint: "Something to think about before reading on.",
      },
      { id: "second", title: "Second step", content: "Go on from there." },
    ],
    conclusion: "What the example shows.",
  },
});
