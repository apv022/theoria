"use client";

/** A figure, a worked example or a question of a draft, working as it will in the reader. */
import {
  authoringLessons,
  fileText,
  type AuthoringPackage,
} from "@theoria/authoring";
import type { PackageDraft } from "@theoria/package-model";
import { parseCsv } from "mcf-npm/interactive";
import {
  Component,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { LessonPartPreview } from "./reader-experience";

type Part = ComponentProps<typeof LessonPartPreview>["part"];

/** While something is being typed it can be impossible to draw. The next version gets a new try. */
class Unfinished extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <p role="status">It can’t be shown until the problems are solved.</p>
    ) : (
      this.props.children
    );
  }
}

/** Only the lesson, its figures with the rows of the files they read. */
function lessonOnly(
  pkg: AuthoringPackage,
  lessonId: string,
  files: PackageDraft["sourceFiles"],
): AuthoringPackage | undefined {
  const lesson = authoringLessons(pkg).find((item) => item.id === lessonId);
  if (!lesson) return undefined;
  const rows = (source: string, columns: readonly string[]) => {
    const file = files.find(({ path }) => path === source);
    try {
      return file ? parseCsv(fileText(file), [...columns]) : [];
    } catch {
      return [];
    }
  };
  const filled = {
    ...lesson,
    activities: lesson.activities.map((activity) => ({
      ...activity,
      ...(activity.blocks
        ? {
            blocks: activity.blocks.map((block) => {
              if (block.kind !== "figure") return block;
              const read = (
                Array.isArray(block.figure.datasets)
                  ? block.figure.datasets
                  : []
              ).filter((data) => data.source);
              return {
                kind: "figure" as const,
                figure: block.figure,
                ...(read.length
                  ? {
                      datasets: Object.fromEntries(
                        read.map((data) => [
                          data.id,
                          rows(
                            (pkg.assets ?? []).find(
                              (asset) => `asset:${asset.id}` === data.source,
                            )?.source ?? data.source!,
                            data.columns ?? [],
                          ),
                        ]),
                      ),
                    }
                  : {}),
              };
            }),
          }
        : {}),
    })),
  };
  return {
    ...pkg,
    kind: "lesson",
    lesson: filled,
  } as unknown as AuthoringPackage;
}

/** The parser orders the fields of an object its own way, and says how a question is evaluated. */
const asParsed = (_key: string, value: unknown): unknown =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(
            ([name, item]) => name !== "evaluation" || item !== "automatic",
          )
          .sort(([a], [b]) => (a < b ? -1 : 1)),
      )
    : value;

export function StudioTryout({
  draft,
  pkg,
  lessonId,
  part,
}: {
  readonly draft: PackageDraft;
  readonly pkg: AuthoringPackage;
  readonly lessonId: string;
  readonly part: Part;
}) {
  // Not with every letter: a figure starts anew whenever it changes.
  const [shown, setShown] = useState({ pkg, lessonId });
  useEffect(() => {
    if (shown.pkg === pkg && shown.lessonId === lessonId) return;
    const timer = setTimeout(
      () => setShown({ pkg, lessonId }),
      shown.lessonId === lessonId ? 300 : 0,
    );
    return () => clearTimeout(timer);
  }, [lessonId, pkg, shown]);
  const files = draft.sourceFiles;
  const only = useMemo(
    () => lessonOnly(shown.pkg, shown.lessonId, files),
    [files, shown],
  );
  const pictures = useMemo(
    () => files.map(({ path, bytes }) => ({ path, bytes })),
    [files],
  );
  // The same content is the same figure: what was set in it stays while something else changes.
  const content = useMemo(
    () =>
      JSON.stringify(
        only && [
          authoringLessons(only)[0]?.activities.map((activity) => [
            activity.questions,
            activity.blocks?.filter(
              ({ kind }) => kind === "figure" || kind === "steps",
            ),
          ]),
          part,
        ],
        asParsed,
      ),
    [only, part],
  );
  const [stable, setStable] = useState({ content, only, pictures });
  if (stable.content !== content) setStable({ content, only, pictures });
  return stable.only ? (
    <Unfinished key={stable.content}>
      <LessonPartPreview
        readerPackage={stable.only}
        lessonId={shown.lessonId}
        part={part}
        sourceFiles={stable.pictures}
      />
    </Unfinished>
  ) : null;
}
