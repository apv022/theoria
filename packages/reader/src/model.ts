import type { FigureRows, ReaderPackage } from "@theoria/mcf-browser";
import { mcfCandidate, type McfVersion } from "@theoria/package-model";
import type { Block } from "mcf-npm/model";

export type ReaderCourse = Extract<ReaderPackage, { kind: "course" }>;
export type ReaderModule = Extract<ReaderPackage, { kind: "module" }>;
export type ReaderLessonPackage = Extract<ReaderPackage, { kind: "lesson" }>;
export type ReaderLesson = ReaderCourse["chapters"][number]["lessons"][number];
export type ReaderActivity = ReaderLesson["activities"][number];
export type ReaderQuestion = ReaderActivity["questions"][number];
export type ReaderChapter = ReaderCourse["chapters"][number];

export type ReaderSteps = Extract<Block, { kind: "steps" }>["steps"];
export type StepCheck = NonNullable<ReaderSteps["steps"][number]["check"]>;

/** A figure with the rows of its data files. */
export interface ReaderFigure {
  readonly figure: Extract<Block, { kind: "figure" }>["figure"];
  readonly rows?: FigureRows;
}

export interface ReaderStructure {
  readonly id: string;
  readonly title: string;
  readonly version: string;
  readonly mcf: McfVersion;
  readonly kind: "course" | "module" | "lesson";
  readonly language: string;
  readonly chapters: readonly ReaderChapter[];
  readonly rubrics: ReaderCourse["rubrics"];
  readonly assets: ReaderCourse["assets"];
  readonly root: string;
}

/** The figures of a lesson by id. Only MCF 1.2 has any. */
export function lessonFigures(
  lesson: ReaderLesson,
): ReadonlyMap<string, ReaderFigure> {
  let figures = figuresOf.get(lesson);
  if (!figures) {
    figures = new Map(
      lesson.activities.flatMap((activity) =>
        (activity.blocks ?? []).flatMap((block) =>
          block.kind === "figure"
            ? [[block.figure.id, readerFigure(block)] as const]
            : [],
        ),
      ),
    );
    figuresOf.set(lesson, figures);
  }
  return figures;
}
const figuresOf = new WeakMap<
  ReaderLesson,
  ReadonlyMap<string, ReaderFigure>
>();

export const readerFigure = (
  block: Extract<Block, { kind: "figure" }> & { datasets?: FigureRows },
): ReaderFigure => ({
  figure: block.figure,
  ...(block.datasets ? { rows: block.datasets } : {}),
});

/**
 * The figure that a question names. Its answer is judged with it, so the link is made once, when
 * the course is opened, and every rule that takes a question finds it here.
 */
export const questionFigure = (
  question: ReaderQuestion,
): ReaderFigure | undefined => questionFigures.get(question);
const questionFigures = new WeakMap<ReaderQuestion, ReaderFigure>();

export function linkFigures(lessons: readonly ReaderLesson[]): void {
  for (const lesson of lessons)
    for (const activity of lesson.activities)
      for (const question of activity.questions) {
        const figure =
          question.figure && lessonFigures(lesson).get(question.figure);
        if (figure) questionFigures.set(question, figure);
      }
}

/** The question of a step as every other rule expects one: it is asked, and worth nothing. */
export function stepQuestion(
  lesson: ReaderLesson,
  check: StepCheck,
): ReaderQuestion {
  const question = { ...check, points: 1, required: false } as ReaderQuestion;
  const figure = check.figure && lessonFigures(lesson).get(check.figure);
  if (figure) questionFigures.set(question, figure);
  return question;
}

export function toReaderStructure(
  value: ReaderPackage,
): ReaderStructure | undefined {
  const course = structureOf(value);
  if (course?.mcf === mcfCandidate) linkFigures(lessonsOf(course));
  return course;
}

function structureOf(value: ReaderPackage): ReaderStructure | undefined {
  if (value.kind === "course") {
    return {
      id: value.id,
      title: value.title,
      version: value.version ?? "0.0.0",
      mcf: value.mcf,
      kind: value.sourceKind ?? "course",
      language: value.language,
      chapters: value.chapters,
      rubrics: value.rubrics,
      assets: value.assets,
      root: value.root,
    };
  }
  if (value.kind === "module") {
    return {
      id: value.id,
      title: value.title,
      version: value.version ?? "0.0.0",
      mcf: value.mcf,
      kind: "module",
      language: value.language,
      chapters: [
        {
          id: "module",
          title: value.title,
          source: "",
          lessons: value.lessons,
        },
      ],
      rubrics: value.rubrics,
      assets: value.assets,
      root: value.root,
    };
  }
  if (value.kind === "lesson") {
    return {
      id: value.id,
      title: value.title,
      version: value.version ?? "0.0.0",
      mcf: value.mcf,
      kind: "lesson",
      language: value.language,
      chapters: [
        {
          id: "lesson",
          title: value.title,
          source: "",
          lessons: [value.lesson],
        },
      ],
      rubrics: value.rubrics,
      assets: value.assets,
      root: value.root,
    };
  }
  return undefined;
}

export const lessonsOf = (value: ReaderStructure): readonly ReaderLesson[] =>
  value.chapters.flatMap((chapter) => chapter.lessons);

export const activityKey = (lessonId: string, activityId: string): string =>
  `${lessonId}:${activityId}`;

export const questionKey = (
  lessonId: string,
  activityId: string,
  questionId: string,
): string => `${lessonId}:${activityId}:${questionId}`;
