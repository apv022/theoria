import { useMemo, useState } from "react";
import { act, readUrl, type Course, type Share } from "../api";
import Link from "../shims/next-link";
import { Cover } from "../parts/cover";
import { navigate } from "../router";
import { refresh, useApp } from "../state";
import { useImport } from "../parts/import";
import { ShareDialog } from "../parts/share";
import {
  ago,
  attempt,
  Button,
  count,
  Empty,
  Icon,
  More,
  PageHead,
  Progress,
  say,
} from "../parts/ui";
import { removeCourse, restartCourse, rollback } from "../parts/course-actions";

type Show = "all" | "going" | "new" | "done";
type Sort = "studied" | "title" | "added";

const shows: readonly { readonly value: Show; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "going", label: "In progress" },
  { value: "new", label: "Not started" },
  { value: "done", label: "Complete" },
];

const matches = (course: Course, show: Show): boolean =>
  show === "all" ||
  (show === "done"
    ? course.percent === 100
    : show === "new"
      ? !course.started
      : course.started && course.percent < 100);

const fold = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function Library() {
  const { state } = useApp();
  const importer = useImport();
  const [show, setShow] = useState<Show>("all");
  const [sort, setSort] = useState<Sort>("studied");
  const [filter, setFilter] = useState("");
  const [sharing, setSharing] = useState<string>();
  const library = state?.library;
  const listed = useMemo(() => {
    const words = fold(filter).split(/\s+/).filter(Boolean);
    return [...(library ?? [])]
      .filter((course) => {
        const text = fold(
          [
            course.title,
            course.description,
            ...(course.subjects ?? []),
            ...(course.authors ?? []),
            ...(course.keywords ?? []),
          ].join(" "),
        );
        return (
          matches(course, show) && words.every((word) => text.includes(word))
        );
      })
      .sort((a, b) =>
        sort === "title"
          ? a.title.localeCompare(b.title)
          : sort === "added"
            ? b.updated - a.updated
            : (b.studied ?? b.added) - (a.studied ?? a.added),
      );
  }, [library, filter, show, sort]);

  if (!state) return <main className="page" aria-busy="true" />;
  const incoming = state.shares.filter(
    (share) => share.direction === "in" && share.state !== "have",
  );
  const last = [...state.library]
    .filter((course) => course.studied && course.percent < 100)
    .sort((a, b) => b.studied! - a.studied!)[0];
  const tools = state.library.length > 1;
  const shared = state.library.find((course) => course.key === sharing);

  return (
    <main className="page">
      <PageHead
        title="Library"
        actions={
          <Button variant="primary" icon="plus" onClick={importer.open}>
            Add a course
          </Button>
        }
      />
      {importer.element}
      {incoming.length ? <Incoming shares={incoming} /> : null}
      {last ? <Continue course={last} /> : null}
      {tools ? (
        <div className="library-tools">
          <label className="ui-search">
            <Icon name="search" />
            <span className="ui-visually-hidden">Filter your courses</span>
            <input
              className="ui-input"
              type="search"
              placeholder="Filter your courses"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
          <div className="ui-chips" role="group" aria-label="Show">
            {shows.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={show === item.value}
                onClick={() => setShow(item.value)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <label className="sort">
            <span className="ui-visually-hidden">Sort by</span>
            <select
              className="ui-select"
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
            >
              <option value="studied">Last studied</option>
              <option value="added">Last added</option>
              <option value="title">Title</option>
            </select>
          </label>
        </div>
      ) : null}
      {state.library.length === 0 ? (
        <Empty
          title="Add your first course"
          actions={
            <>
              <Button variant="primary" icon="plus" onClick={importer.open}>
                Choose a file
              </Button>
              <Link className="ui-button" data-variant="outline" href="/studio">
                Write one yourself
              </Link>
            </>
          }
        >
          A course is one file that ends in .mcf.zip. Choose it here, or drop it
          on this window. It stays on your own devices.
        </Empty>
      ) : listed.length ? (
        <ul className="course-grid" aria-label="Your courses">
          {listed.map((course) => (
            <li key={course.key}>
              <CourseCard
                course={course}
                onShare={() => setSharing(course.key)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty
          title="Nothing matches"
          actions={
            <Button
              onClick={() => {
                setFilter("");
                setShow("all");
              }}
            >
              Show all courses
            </Button>
          }
        />
      )}
      {shared ? (
        <ShareDialog course={shared} onClose={() => setSharing(undefined)} />
      ) : null}
    </main>
  );
}

function Incoming({ shares }: { readonly shares: readonly Share[] }) {
  const names = [...new Set(shares.map((share) => share.name))];
  return (
    <Link className="incoming ui-card" href="/shared">
      <Icon name="people" />
      <span>
        <strong>
          {names.length === 1
            ? names[0]
            : count(names.length, "person", "people")}
        </strong>{" "}
        {names.length === 1 ? "shares" : "share"}{" "}
        {shares.length === 1
          ? shares[0]!.title
          : count(shares.length, "course")}{" "}
        with you
      </span>
      <Icon name="chevron-end" />
    </Link>
  );
}

function Continue({ course }: { readonly course: Course }) {
  return (
    <section className="continue ui-card" aria-labelledby="continue-title">
      <Cover course={course} />
      <div className="continue-text">
        <p className="eyebrow">Pick up where you left off</p>
        <h2 id="continue-title">{course.lesson_title ?? course.title}</h2>
        <p className="ui-muted">
          {course.title}
          {course.studied ? `, ${ago(course.studied)}` : ""}
        </p>
        <Progress
          percent={course.percent}
          label={`${course.percent}% complete`}
        />
      </div>
      <Link className="ui-button" data-variant="primary" href={course.path}>
        Continue
      </Link>
    </section>
  );
}

function CourseCard({
  course,
  onShare,
}: {
  readonly course: Course;
  readonly onShare: () => void;
}) {
  const about = `/course/${encodeURIComponent(course.key)}`;
  return (
    <article className="course-card" data-testid="course" data-key={course.key}>
      <Link
        className="course-card-main"
        href={course.problem ? about : course.started ? course.path : about}
      >
        <Cover course={course} />
        <h2>{course.title}</h2>
      </Link>
      {course.problem ? (
        <p className="course-problem" role="alert">
          <Icon name="warning" /> {course.problem}
        </p>
      ) : (
        <Progress
          percent={course.percent}
          label={`${course.title}: ${course.percent}% complete`}
        />
      )}
      <div className="course-card-foot">
        <span className="ui-muted">
          {course.percent === 100
            ? "Complete"
            : course.started
              ? `${course.lessons_done} of ${count(course.lessons, "lesson")}`
              : count(course.lessons, "lesson")}
        </span>
        <More
          label={`Actions for ${course.title}`}
          items={[
            { label: "About this course", run: () => navigate(about) },
            { label: "Share", run: onShare },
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
            { label: "Remove", run: () => void removeCourse(course) },
          ]}
        />
      </div>
    </article>
  );
}

export const download = (course: Course): void => {
  const link = document.createElement("a");
  link.href = `/x/export/${encodeURIComponent(course.key)}`;
  link.download = "";
  link.click();
};

export const editCopy = (course: Course): Promise<boolean> =>
  attempt(async () => {
    const made = await act<{ path: string }>("draft.create", {
      course: course.key,
    });
    await refresh();
    say(
      "This is a draft. The course in your library stays as it is until you put the draft in its place.",
    );
    navigate(made.path);
  });

export { readUrl };
