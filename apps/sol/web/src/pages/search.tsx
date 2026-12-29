import { useEffect, useRef, useState } from "react";
import { act, explain } from "../api";
import Link from "../shims/next-link";
import { useApp } from "../state";
import { navigate, useLocation } from "../router";
import { Empty, Icon, PageHead } from "../parts/ui";

interface Hit {
  readonly course: string;
  readonly course_title: string;
  readonly lesson: string;
  readonly title: string;
  readonly text?: string;
  readonly path: string;
}

const fold = (value: string) =>
  [...value].map((c) => c.normalize("NFD")[0]!.toLowerCase()).join("");

/** Marks the words that were looked for. */
function Marked({
  text,
  query,
}: {
  readonly text: string;
  readonly query: string;
}) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const folded = fold(text);
  if (folded.length !== text.length || !words.length) return <>{text}</>;
  const parts: (string | { readonly hit: string })[] = [];
  let at = 0;
  while (at < text.length) {
    let next = -1;
    let length = 0;
    for (const word of words) {
      const found = folded.indexOf(word, at);
      if (
        found >= 0 &&
        (next < 0 || found < next || (found === next && word.length > length))
      ) {
        next = found;
        length = word.length;
      }
    }
    if (next < 0) break;
    parts.push(text.slice(at, next), { hit: text.slice(next, next + length) });
    at = next + length;
  }
  parts.push(text.slice(at));
  return (
    <>
      {parts.map((part, index) =>
        typeof part === "string" ? part : <mark key={index}>{part.hit}</mark>,
      )}
    </>
  );
}

export function SearchPage() {
  const { state } = useApp();
  const query = useLocation().searchParams.get("q") ?? "";
  const [text, setText] = useState(query);
  const [found, setFound] = useState<{
    readonly query: string;
    readonly hits: readonly Hit[];
  }>();
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) input.current?.focus();
  }, []);
  useEffect(() => {
    const words = text.trim();
    const timer = setTimeout(() => {
      navigate(words ? `/search?q=${encodeURIComponent(words)}` : "/search", {
        replace: true,
        keep: true,
      });
      if (words.length < 2) {
        setFound(undefined);
        return;
      }
      act<Hit[]>("search", { query: words, limit: 60 }).then(
        (hits) => {
          setError(undefined);
          setFound({ query: words, hits });
        },
        (reason: unknown) => setError(explain(reason)),
      );
    }, 180);
    return () => clearTimeout(timer);
  }, [text]);
  const groups = new Map<string, Hit[]>();
  for (const hit of found?.hits ?? [])
    groups.set(hit.course, [...(groups.get(hit.course) ?? []), hit]);
  return (
    <main className="page">
      <PageHead title="Search" />
      <label className="ui-search search-all" data-size="lg">
        <Icon name="search" />
        <span className="ui-visually-hidden">Search every lesson</span>
        <input
          ref={input}
          className="ui-input"
          type="search"
          placeholder="Search every lesson"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <p className="ui-muted" role="status">
        {found
          ? found.hits.length
            ? `${found.hits.length}${found.hits.length === 60 ? " or more" : ""} ${found.hits.length === 1 ? "lesson" : "lessons"}`
            : ""
          : state && !state.library.length
            ? "There are no courses to search yet."
            : "Titles, text and questions of all your courses."}
      </p>
      {found && !found.hits.length ? (
        <Empty title="Nothing found">
          All the words have to be in the same lesson. Try fewer, or another
          form of a word.
        </Empty>
      ) : null}
      {[...groups].map(([course, hits]) => (
        <section
          className="search-group"
          key={course}
          aria-label={hits[0]!.course_title}
        >
          <h2>{hits[0]!.course_title}</h2>
          <ul className="ui-list" data-variant="grouped">
            {hits.map((hit) => (
              <li key={hit.path}>
                <Link className="ui-row ui-row-link" href={hit.path}>
                  <span className="ui-row-main">
                    <span className="ui-row-title">
                      <Marked text={hit.title} query={found!.query} />
                    </span>
                    {hit.text && hit.text !== hit.title ? (
                      <span className="ui-row-meta">
                        <Marked text={hit.text} query={found!.query} />
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
