import { activityParts } from "./content";
import { foldCase } from "./evaluation";
import {
  lessonsOf,
  type ReaderFigure,
  type ReaderSteps,
  type ReaderStructure,
} from "./model";

export interface CourseSearchEntry {
  readonly lessonId: string;
  readonly lessonTitle: string;
  readonly activityId?: string;
  readonly activityTitle?: string;
  readonly text: string;
  readonly folded: string;
}

export interface CourseSearchResult {
  readonly lessonId: string;
  readonly lessonTitle: string;
  readonly activityId?: string;
  readonly activityTitle?: string;
  readonly before: string;
  readonly match: string;
  readonly after: string;
}

// One folded character for each source character, so that a match can be cut out of the source.
const fold = (value: string): string =>
  [...value]
    .map((character) => {
      const plain = foldCase(character.normalize("NFD").replace(/\p{M}/gu, ""));
      return plain.length === character.length ? plain : character;
    })
    .join("");

const plainText = (source: string): string =>
  source
    .replace(/^[ \t]*(?:`{3,}|~{3,}).*$/gm, " ")
    .replace(/[!@]?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]*>/g, " ")
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gm, "")
    .replace(/[*`|]|_{2,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const figureText = ({ figure }: ReaderFigure): string =>
  [
    figure.title,
    figure.description,
    figure.caption,
    figure.fallback?.text,
    ...figure.views.flatMap((view) => [view.title, view.description]),
  ]
    .filter((text) => typeof text === "string")
    .join("\n");

const stepsText = (steps: ReaderSteps): string =>
  [
    steps.title,
    steps.introduction,
    ...steps.steps.flatMap((step) => [
      step.title,
      step.content,
      step.check?.prompt,
    ]),
    steps.conclusion,
  ]
    .filter(Boolean)
    .join("\n");

/** The text of a course for searching. Answers, hints and feedback stay out: search can't spoil them. */
export function courseSearchIndex(
  course: ReaderStructure,
): readonly CourseSearchEntry[] {
  const entries: CourseSearchEntry[] = [];
  const add = (entry: Omit<CourseSearchEntry, "folded">) => {
    const text = entry.text.normalize("NFC");
    entries.push({ ...entry, text, folded: fold(text) });
  };
  for (const lesson of lessonsOf(course)) {
    add({
      lessonId: lesson.id,
      lessonTitle: lesson.title,
      text: [lesson.title, lesson.description].filter(Boolean).join(". "),
    });
    for (const activity of lesson.activities) {
      const body = activityParts(activity).map((part) =>
        part.type === "text"
          ? part.source
          : part.type === "figure"
            ? figureText(part.figure)
            : part.type === "steps"
              ? stepsText(part.steps)
              : part.type === "question"
                ? [
                    part.question.prompt,
                    ...(part.question.options ?? []).map((item) => item.text),
                    ...(part.question.premises ?? []).map((item) => item.text),
                  ].join("\n")
                : "",
      );
      add({
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        activityId: activity.id,
        ...(activity.title ? { activityTitle: activity.title } : {}),
        text: plainText([activity.title ?? "", ...body].join("\n")),
      });
    }
  }
  return entries;
}

/** Entries that hold every word of the query, titles first, then in course order. */
export function searchCourse(
  index: readonly CourseSearchEntry[],
  query: string,
  limit = 30,
): readonly CourseSearchResult[] {
  const needles = fold(query.normalize("NFC")).split(/\s+/u).filter(Boolean);
  if (!needles.length) return [];
  return index
    .filter((entry) => needles.every((word) => entry.folded.includes(word)))
    .map((entry) => ({
      entry,
      title: needles.every((word) =>
        fold(
          entry.activityTitle ?? (entry.activityId ? "" : entry.lessonTitle),
        ).includes(word),
      ),
    }))
    .sort((left, right) => Number(right.title) - Number(left.title))
    .slice(0, limit)
    .map(({ entry }) => {
      const at = entry.folded.indexOf(needles[0]!);
      const end = at + needles[0]!.length;
      const from = Math.max(0, at - 60);
      const to = Math.min(entry.text.length, end + 100);
      return {
        lessonId: entry.lessonId,
        lessonTitle: entry.lessonTitle,
        ...(entry.activityId ? { activityId: entry.activityId } : {}),
        ...(entry.activityTitle ? { activityTitle: entry.activityTitle } : {}),
        before: `${from ? "…" : ""}${entry.text.slice(from, at)}`,
        match: entry.text.slice(at, end),
        after: `${entry.text.slice(end, to)}${to < entry.text.length ? "…" : ""}`,
      };
    });
}
