import { useEffect, useState } from "react";
import { act, explain, type Mark } from "../api";
import Link from "../shims/next-link";
import { onChange } from "../state";
import { Empty, PageHead } from "../parts/ui";
import { Marks } from "./course";

interface Review {
  readonly course: string;
  readonly lesson: string;
  readonly activity: string;
  readonly question?: string;
  readonly title: string;
  readonly path: string;
}

/** Bookmarks, notes, and written work that waits for the learner's own review, of every course. */
export function Saved() {
  const [data, setData] = useState<{
    readonly marks: readonly Mark[];
    readonly notes: readonly Mark[];
    readonly open: readonly Review[];
  }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current = true;
    const load = () =>
      Promise.all([
        act<Mark[]>("bookmark.list"),
        act<Mark[]>("note.list"),
        act<Review[]>("review.list", { open: true }),
      ]).then(
        ([marks, notes, open]) => current && setData({ marks, notes, open }),
        (reason: unknown) => current && setError(explain(reason)),
      );
    void load();
    const stop = onChange((change) => {
      if (change.kind === "learning" || change.kind === "library") void load();
    });
    return () => {
      current = false;
      stop();
    };
  }, []);
  return (
    <main className="page" aria-busy={!data && !error}>
      <PageHead title="Saved" />
      {error ? <p role="alert">{error}</p> : null}
      {data && !data.marks.length && !data.notes.length && !data.open.length ? (
        <Empty title="Nothing saved yet">
          Bookmark a lesson or write a note while you read, and it shows up
          here. So does written work that you still have to go over yourself.
        </Empty>
      ) : null}
      {data?.open.length ? (
        <section aria-labelledby="review-title">
          <h2 id="review-title">To go over</h2>
          <ul className="ui-list" data-variant="grouped">
            {data.open.map((item) => (
              <li key={`${item.path} ${item.question ?? ""}`}>
                <Link className="ui-row ui-row-link" href={item.path}>
                  <span className="ui-row-main">
                    <span className="ui-row-title">{item.title}</span>
                    <span className="ui-row-meta">
                      {item.question ? "Written answer" : "Assignment"}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {data?.marks.length ? (
        <section aria-labelledby="bookmarks-title">
          <h2 id="bookmarks-title">Bookmarks</h2>
          <Marks list={data.marks} withCourse />
        </section>
      ) : null}
      {data?.notes.length ? (
        <section aria-labelledby="notes-title">
          <h2 id="notes-title">Notes</h2>
          <Marks list={data.notes} withCourse />
        </section>
      ) : null}
    </main>
  );
}
