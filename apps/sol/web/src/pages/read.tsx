import type { LearnerProgress } from "@theoria/package-model";
import {
  lessonsOf,
  toReaderStructure,
  type ReaderStructure,
} from "@theoria/reader";
import type { ReaderPackage } from "@theoria/mcf-browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ReaderCoursePresentation } from "../../../../web/components/reader-experience";
import {
  ReaderHostContext,
  type HandedInFile,
  type ReaderHost,
} from "../../../../web/components/reader-host";
import { assetUrl, enc, explain, get, put, readUrl } from "../api";
import { Learner } from "../learner";
import { anyFile, look, setLook } from "../look";
import { useFormulas } from "../parts/formulas";
import { navigate, useLocation } from "../router";
import Link from "../shims/next-link";
import { useApp } from "../state";
import { LessonNotes, SelectionTools, useHighlights } from "../parts/notes";
import { choose, Dialog, Empty, Icon, IconButton } from "../parts/ui";
import { textSizes } from "./settings";

type Open =
  | { readonly at: "opening" }
  | { readonly at: "failed"; readonly why: string }
  | {
      readonly at: "ready";
      readonly learner: Learner;
      readonly structure: ReaderStructure;
      readonly blob: string;
    };

export function Read({ id }: { readonly id: string }) {
  const { state } = useApp();
  const course = state?.library.find((item) => item.key === id);
  const blob = course?.blob;
  const known = Boolean(state);
  const [open, setOpen] = useState<Open>({ at: "opening" });
  useEffect(() => {
    if (!known) return;
    if (!blob) {
      setOpen({ at: "failed", why: "This course is not in your library." });
      return;
    }
    const stop = new AbortController();
    let learner: Learner | undefined;
    void (async () => {
      try {
        const value = await get<ReaderPackage>(
          `/x/course/${enc(id)}`,
          stop.signal,
        );
        const structure = toReaderStructure(value);
        if (!structure) throw new Error("This package holds nothing to study.");
        learner = await Learner.open(id, structure, stop.signal);
        if (stop.signal.aborted) learner.close();
        else setOpen({ at: "ready", learner, structure, blob });
      } catch (reason) {
        if (!stop.signal.aborted)
          setOpen({ at: "failed", why: explain(reason) });
      }
    })();
    return () => {
      stop.abort();
      learner?.close();
    };
  }, [id, blob, known]);

  if (open.at === "opening")
    return (
      <main className="page" aria-busy="true">
        <p className="ui-muted opening" role="status">
          Opening the course
        </p>
      </main>
    );
  if (open.at === "failed")
    return (
      <main className="page">
        <Empty
          title="This course can't be opened"
          actions={
            <Link className="ui-button" data-variant="primary" href="/">
              Go to the library
            </Link>
          }
        >
          {open.why}
        </Empty>
      </main>
    );
  return <Reading key={`${id} ${open.blob}`} id={id} {...open} />;
}

const editable = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    // Figures use the arrow keys for their own points and views.
    "input, textarea, select, [contenteditable], dialog, [role=menu], .mcf-ui",
  ) !== null;

const shortcuts: readonly (readonly [string, string])[] = [
  ["→ or N", "Next lesson"],
  ["← or P", "Previous lesson"],
  ["J and K", "Next and previous part of the lesson"],
  ["B", "Bookmark this lesson"],
  ["F", "Study mode, only the lesson on the whole screen"],
  ["/", "Search this course"],
  ["Esc", "Leave study mode"],
];

function Reading({
  id,
  learner,
  structure,
  blob,
}: {
  readonly id: string;
  readonly learner: Learner;
  readonly structure: ReaderStructure;
  readonly blob: string;
}) {
  const location = useLocation();
  const { progress, unsaved } = useSyncExternalStore(
    learner.subscribe,
    learner.view,
  );
  const [help, setHelp] = useState(false);
  const lessons = useMemo(() => lessonsOf(structure), [structure]);
  const wanted = decodeURIComponent(location.pathname.split("/")[3] ?? "");
  const lesson =
    lessons.find((item) => item.id === wanted) ??
    lessons.find((item) => item.id === progress.currentLessonId) ??
    lessons[0]!;
  const resolveAsset = useCallback(
    (path: string) => assetUrl(blob, path),
    [blob],
  );
  useHighlights(progress.notes, lesson.id);
  useFormulas(lesson.id);

  useEffect(() => {
    document.title = `${lesson.title} · ${structure.title} · Theoria`;
  }, [lesson, structure]);

  // The address always names the lesson, so a link to it or a reload comes back here.
  const resumed = useRef(false);
  useEffect(() => {
    const first = !resumed.current;
    resumed.current = true;
    const activity = location.hash
      ? decodeURIComponent(location.hash.slice(1))
      : first && !wanted
        ? learner.view().progress.currentActivityId
        : undefined;
    if (wanted !== lesson.id)
      navigate(readUrl(id, lesson.id, activity), { replace: true, keep: true });
    if (!activity) return;
    const place = document.getElementById(`place-${lesson.id}:${activity}`);
    if (place && place !== document.querySelector(".reader-activity")) {
      place.scrollIntoView({ block: "start" });
      place.focus({ preventScroll: true });
    }
    // Only when the address changes, not when the record does.
  }, [location.href]);

  // Remembers which part was on the screen, for next time and for the other devices.
  const shown = useRef("");
  useEffect(() => {
    const parts = [
      ...document.querySelectorAll<HTMLElement>(".reader-activity"),
    ];
    const visible = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        clearTimeout(timer);
        timer = setTimeout(() => {
          const top = parts.find((part) => visible.has(part.id));
          if (!top) return;
          const activity = top.id.slice(`place-${lesson.id}:`.length);
          const now = `${lesson.id}:${activity}`;
          const { currentLessonId, currentActivityId } =
            learner.view().progress;
          if (
            now === shown.current ||
            (currentLessonId === lesson.id && currentActivityId === activity)
          )
            return;
          shown.current = now;
          learner.patch({
            currentLessonId: lesson.id,
            currentActivityId: activity,
          });
        }, 1200);
      },
      { rootMargin: "-15% 0px -45% 0px" },
    );
    for (const part of parts) watch.observe(part);
    return () => {
      clearTimeout(timer);
      watch.disconnect();
    };
  }, [learner, lesson]);

  useEffect(() => {
    const press = (selector: string) =>
      document.querySelector<HTMLElement>(selector)?.click();
    const step = (direction: 1 | -1) => {
      const parts = [
        ...document.querySelectorAll<HTMLElement>(
          ".reader-activity, .reader-question, .reader-activity > .reader-figure",
        ),
      ];
      const line = innerHeight * 0.25;
      const next =
        direction > 0
          ? parts.find((part) => part.getBoundingClientRect().top > line + 4)
          : parts
              .filter((part) => part.getBoundingClientRect().top < line - 40)
              .pop();
      if (!next) return;
      next.focus({ preventScroll: true });
      scrollBy({ top: next.getBoundingClientRect().top - line + 20 });
    };
    const keys = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        editable(event.target)
      )
        return;
      const run: Record<string, () => void> = {
        ArrowRight: () => press(".reader-lesson-nav [rel=next]"),
        n: () => press(".reader-lesson-nav [rel=next]"),
        ArrowLeft: () => press(".reader-lesson-nav [rel=prev]"),
        p: () => press(".reader-lesson-nav [rel=prev]"),
        j: () => step(1),
        k: () => step(-1),
        b: () => press(".lesson-tools .bookmark-button"),
        f: () => press(".study-button"),
        "/": () => {
          const search = document.querySelector<HTMLInputElement>(
            ".course-search input",
          );
          if (!search?.checkVisibility()) press(".reader-outline-toggle");
          requestAnimationFrame(() => search?.focus());
        },
        "?": () => setHelp(true),
      };
      const action = run[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);

  const host = useMemo<ReaderHost>(
    () => ({
      exit: {
        href: `/course/${enc(id)}`,
        label: (
          <>
            <Icon name="arrow-start" />
            <span>Close</span>
          </>
        ),
        name: "Close the course",
      },
      tools: (
        <>
          <IconButton
            icon="text"
            label="Text size"
            className="text-size-button"
            onClick={(event) => {
              void choose(event.currentTarget, {
                title: "Text size",
                value: look().text,
                options: textSizes,
              }).then((text) => text && setLook({ text }));
            }}
          />
          <IconButton
            icon="info"
            label="Keyboard shortcuts"
            className="keys-button"
            onClick={() => setHelp(true)}
          />
        </>
      ),
      afterLesson: (item) => (
        <LessonNotes
          learner={learner}
          notes={learner.view().progress.notes}
          lesson={item.id}
        />
      ),
      keepFile: async (file) => {
        const kept = await put<{ hash: string; size: number }>(
          `/x/handin?name=${enc(file.name)}`,
          file,
        );
        const done: HandedInFile & { readonly blob: string } = {
          name: file.name,
          size: file.size,
          type: file.type,
          blob: kept.hash,
        };
        return done;
      },
      anyFile,
      fileHref: (activity, index) =>
        `/x/handin/${enc(id)}/${enc(activity)}/${index}`,
    }),
    // Notes are read when the lesson is drawn, so the host has to change with them.
    [id, learner, progress.notes],
  );
  const changeLesson = useCallback(
    (next: string) => {
      navigate(readUrl(id, next), { keep: true });
      const view = learner.view().progress;
      if (view.currentLessonId !== next) {
        const { currentActivityId: _left, ...rest } = view;
        void _left;
        learner.change({ ...rest, currentLessonId: next } as LearnerProgress);
      }
    },
    [id, learner],
  );

  return (
    <main className="reading" id="main">
      {unsaved ? (
        <div className="reader-unsaved" role="alert">
          <p>
            <strong>Not saved yet.</strong> {unsaved} Your answers are kept in
            this browser and saved as soon as Theoria is back.
          </p>
          <button
            type="button"
            className="ui-button"
            data-size="sm"
            onClick={learner.flush}
          >
            Try now
          </button>
        </div>
      ) : null}
      <ReaderHostContext.Provider value={host}>
        <ReaderCoursePresentation
          course={structure}
          progress={progress}
          resolveAsset={resolveAsset}
          currentLessonId={lesson.id}
          mode="reader"
          onProgress={learner.change}
          onLessonChange={changeLesson}
        />
      </ReaderHostContext.Provider>
      <SelectionTools learner={learner} lesson={lesson.id} />
      {help ? (
        <Dialog title="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <dl className="ui-dl shortcuts">
            {shortcuts.map(([key, what]) => (
              <div key={key}>
                <dt>
                  <kbd className="ui-kbd">{key}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      ) : null}
    </main>
  );
}
