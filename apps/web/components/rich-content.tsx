"use client";

import {
  applyRichStyles,
  renderRichContent,
  type AssetResolver,
  type ReaderLesson,
  type ReaderStructure,
} from "@theoria/reader";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type MouseEvent,
} from "react";

/** Opens a lesson that course text links to. */
export const LessonLinkContext = createContext<(lessonId: string) => void>(
  () => undefined,
);

export interface RichContentProps {
  readonly source: string;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
}

export function RichContent({
  source,
  lesson,
  course,
  resolveAsset,
}: RichContentProps) {
  const openLesson = useContext(LessonLinkContext);
  const root = useRef<HTMLDivElement>(null);
  const rendered = useMemo(
    () => renderRichContent(source, lesson, course, resolveAsset),
    [course, lesson, resolveAsset, source],
  );
  const markup = useMemo(() => ({ __html: rendered.html }), [rendered]);
  useLayoutEffect(() => {
    if (root.current) applyRichStyles(root.current);
  }, [markup]);
  const follow = (event: MouseEvent) => {
    const target = (event.target as Element).closest?.("[data-mcf-lesson]");
    if (!target) return;
    event.preventDefault();
    openLesson(target.getAttribute("data-mcf-lesson")!);
  };
  return (
    <>
      <div
        ref={root}
        className="reader-rich"
        onClick={follow}
        dangerouslySetInnerHTML={markup}
      />
      {rendered.hasRemoteResources ? (
        <p className="offline-limit">
          Some media is remote and may be unavailable offline.
        </p>
      ) : null}
    </>
  );
}
