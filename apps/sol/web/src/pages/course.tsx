import { useEffect, useMemo, useState } from "react";
import { toReaderStructure, type ReaderStructure } from "@theoria/reader";
import type { ReaderPackage } from "@theoria/mcf-browser";
import { act, explain, get, readUrl, type Mark } from "../api";
import { navigate } from "../router";
import Link from "../shims/next-link";
import { Cover } from "../parts/cover";
import { onChange, refresh, useApp } from "../state";
import { ShareDialog } from "../parts/share";
import {
  attempt,
  Button,
  count,
  duration,
  Empty,
  Icon,
  More,
  PageHead,
  Progress,
  size,
} from "../parts/ui";
import { removeCourse, restartCourse, rollback } from "../parts/course-actions";
import { download, editCopy } from "./library";
import { type LearnerProgress, mcfVersionName } from "@theoria/package-model";

/** What a course is, how far one is, and everything that can be done with it. */
export function CoursePage({ id }: { readonly id: string }) {
  const { state } = useApp();
  const course = state?.library.find((item) => item.key === id);
  const [open, setOpen] = useState<{
    readonly structure?: ReaderStructure;
    readonly progress?: LearnerProgress;
    readonly error?: string;
  }>({});
  const [marks, setMarks] = useState<readonly Mark[]>([]);
  const [sharing, setSharing] = useState(false);
  const blob = course?.blob;
  useEffect(() => {
    if (!blob) return;
    let current = true;
    const load = () => {
      const key = encodeURIComponent(id);
      Promise.all([
        get<ReaderPackage>(`/x/course/${key}`),
        get<LearnerProgress>(`/x/learn/${key}`),
      ]).then(
        ([value, progress]) => {
          const structure = toReaderStructure(value);
          if (current)
            setOpen(
              structure
                ? { structure, progress }
                : { error: "This package can't be studied." },
            );
        },
        (reason: unknown) => {
          if (current) setOpen({ error: explain(reason) });
        },
      );
      Promise.all([
        act<Mark[]>("bookmark.list", { course: id }),
        act<Mark[]>("note.list", { course: id }),
      ]).then(
        (lists) => {
          if (current) setMarks(lists.flat());
        },
        () => {},
      );
    };
    load();
    const stop = onChange((change) => {
      if (change.course === id) load();
    });
    return () => {
      current = false;
      stop();
    };
  }, [id, blob]);
  const facts = useMemo(
    () =>
      course
        ? ([
            ["Lessons", String(course.lessons)],
            ["Questions", String(course.questions)],
            ["Time", duration(course.duration)],
            ["Level", course.level],
            ["By", course.authors?.join(", ")],
            ["Subjects", course.subjects?.join(", ")],
            ["Licence", course.license],
            ["Version", course.version || "without a number"],
            [
              "Format",
              `MCF ${mcfVersionName(course.mcf)}, ${size(course.size)}`,
            ],
          ].filter((row) => row[1]) as [string, string][])
        : [],
    [course],
  );
  if (!state) return <main className="page" aria-busy="true" />;
  if (!course)
    return (
      <main className="page">
        <PageHead title="Not in your library" />
        <Empty
          title="This course isn't here"
          actions={
            <Link className="ui-button" data-variant="primary" href="/">
              Go to the library
            </Link>
          }
        >
          It may have been removed on another of your devices.
        </Empty>
      </main>
    );
  return (
    <main className="page">
      <PageHead
        title={course.title}
        up={
          <Link className="up" href="/">
            <Icon name="arrow-start" /> Library
          </Link>
        }
        actions={
          <>
            <Button icon="share" onClick={() => setSharing(true)}>
              Share
            </Button>
            <More
              label="More for this course"
              items={[
                { label: "Save the course file", run: () => download(course) },
                {
                  label: "Edit a copy in the studio",
                  run: () => void editCopy(course),
                },
                course.previous && {
                  label: "Go back a version",
                  hint: `To ${course.previous.version || "the one before"}`,
                  run: () => void rollback(course),
                },
                course.started && {
                  label: "Start again",
                  run: () => void restartCourse(course),
                },
                {
                  label: "Remove",
                  run: () =>
                    void removeCourse(course).then(
                      (gone) => gone && navigate("/"),
                    ),
                },
              ]}
            />
          </>
        }
      />
      <div className="ui-split about-course">
        <div className="ui-stack">
          {course.description ? (
            <p className="lede">{course.description}</p>
          ) : null}
          {open.error ? (
            <div className="ui-alert" data-tone="danger" role="alert">
              <p>{open.error}</p>
            </div>
          ) : null}
          {open.structure ? (
            <Contents
              id={id}
              structure={open.structure}
              progress={open.progress}
            />
          ) : null}
          {marks.length ? (
            <section aria-labelledby="marks-title">
              <h2 id="marks-title">Bookmarks and notes</h2>
              <Marks list={marks} />
            </section>
          ) : null}
        </div>
        <aside
          className="ui-stack"
          data-sticky=""
          aria-label="About this course"
        >
          <Cover course={course} />
          <Progress
            percent={course.percent}
            label={`${course.percent}% complete`}
          />
          <Link
            className="ui-button"
            data-variant="primary"
            data-size="lg"
            data-block=""
            href={course.path}
          >
            {course.percent === 100
              ? "Open again"
              : course.started
                ? "Continue"
                : "Start"}
          </Link>
          <p className="ui-hint">
            {course.started
              ? `${course.lessons_done} of ${count(course.lessons, "lesson")} complete`
              : "Your answers and notes stay in your own Sol."}
          </p>
          <dl className="ui-dl">
            {facts.map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </div>
      {sharing ? (
        <ShareDialog course={course} onClose={() => setSharing(false)} />
      ) : null}
    </main>
  );
}

function Contents({
  id,
  structure,
  progress,
}: {
  readonly id: string;
  readonly structure: ReaderStructure;
  readonly progress: LearnerProgress | undefined;
}) {
  return (
    <section aria-labelledby="contents-title">
      <h2 id="contents-title" className="ui-visually-hidden">
        Contents
      </h2>
      {structure.chapters.map((chapter) => (
        <section className="chapter" key={chapter.id}>
          {structure.chapters.length > 1 ||
          chapter.title !== structure.title ? (
            <h3>{chapter.title}</h3>
          ) : null}
          <ol className="lesson-list">
            {chapter.lessons.map((lesson) => {
              const done = progress?.lessons[lesson.id];
              return (
                <li key={lesson.id}>
                  <Link href={readUrl(id, lesson.id)}>
                    <span
                      className="lesson-state"
                      data-done={done || undefined}
                    >
                      {done ? <Icon name="check" /> : null}
                    </span>
                    <span>
                      {lesson.title}
                      {done ? (
                        <span className="ui-visually-hidden">, complete</span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </section>
  );
}

export function Marks({
  list,
  withCourse = false,
}: {
  readonly list: readonly Mark[];
  readonly withCourse?: boolean;
}) {
  const remove = (mark: Mark) =>
    void attempt(async () => {
      if (mark.id.includes(":") || mark.id === mark.lesson)
        await act("bookmark.remove", {
          course: mark.course,
          lesson: mark.lesson,
          ...(mark.activity ? { activity: mark.activity } : {}),
        });
      else await act("note.remove", { course: mark.course, id: mark.id });
      await refresh();
    });
  return (
    <ul className="ui-list" data-variant="grouped">
      {list.map((mark) => (
        <li key={`${mark.course} ${mark.id}`}>
          <div className="ui-row mark">
            <Icon
              name={
                mark.quote ||
                (mark.text && mark.id !== mark.lesson && !mark.id.includes(":"))
                  ? "note"
                  : "bookmark"
              }
            />
            <div className="ui-row-main">
              {mark.gone ? (
                <span className="ui-row-title">{mark.title}</span>
              ) : (
                <Link className="ui-row-title" href={mark.path}>
                  {mark.title}
                </Link>
              )}
              {mark.quote ? <q>{mark.quote}</q> : null}
              {mark.text ? (
                <span className="mark-text">{mark.text}</span>
              ) : null}
              {withCourse || mark.gone ? (
                <span className="ui-row-meta">
                  {withCourse ? mark.course_title : ""}
                  {mark.gone
                    ? " This place is not in the current version."
                    : ""}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              className="ui-button ui-icon-button"
              data-variant="quiet"
              aria-label={`Delete: ${mark.title}`}
              onClick={() => remove(mark)}
            >
              <Icon name="trash" />
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
