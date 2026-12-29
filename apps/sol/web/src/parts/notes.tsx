import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Learner, Note, Progress } from "../learner";
import { Button, Dialog, IconButton } from "./ui";

/** The words a learner chose, and where they are. */
interface Chosen {
  readonly quote: string;
  readonly activity?: string;
  readonly at: DOMRect;
}

const newId = (): string =>
  crypto.randomUUID().replaceAll("-", "").slice(0, 12);
const squeeze = (value: string) => value.replace(/\s+/g, " ").trim();

/** Finds a quote in the lesson. Whitespace may differ: the page breaks lines, the note doesn't. */
export function findQuote(root: Element, quote: string): Range | undefined {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const places: { readonly node: Text; readonly offset: number }[] = [];
  let text = "";
  for (
    let node = walker.nextNode() as Text | null;
    node;
    node = walker.nextNode() as Text | null
  ) {
    // KaTeX keeps a second, hidden copy of every formula for screen readers.
    if (
      node.parentElement?.closest(
        ".katex-mathml, button, textarea, .reader-notes",
      )
    )
      continue;
    for (let offset = 0; offset < node.data.length; offset++) {
      const blank = /\s/.test(node.data[offset]!);
      if (blank && (text === "" || text.endsWith(" "))) continue;
      text += blank ? " " : node.data[offset]!;
      places.push({ node, offset });
    }
  }
  const at = text.indexOf(squeeze(quote));
  if (at < 0) return undefined;
  const first = places[at]!;
  const last = places[at + squeeze(quote).length - 1]!;
  const range = document.createRange();
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return range;
}

const spoken = (range: Range): string => {
  const copy = range.cloneContents();
  for (const hidden of copy.querySelectorAll(".katex-mathml")) hidden.remove();
  return squeeze(copy.textContent ?? "");
};

/** Marks the quoted words in the lesson. The page itself isn't touched, so nothing can break it. */
export function useHighlights(notes: Progress["notes"], lesson: string): void {
  useEffect(() => {
    if (!("highlights" in CSS)) return;
    let frame = 0;
    const paint = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const root = document.querySelector(".reader-lesson");
        if (!root) return;
        const ranges = Object.values(notes)
          .filter((note) => note.lesson === lesson && note.quote)
          .map((note) => {
            const activity =
              note.activity &&
              document.getElementById(`place-${lesson}:${note.activity}`);
            return findQuote(activity || root, note.quote!);
          })
          .filter((range) => range !== undefined);
        CSS.highlights.set("theoria-note", new Highlight(...ranges));
      });
    };
    paint();
    const root = document.querySelector(".reader-lesson");
    const seen = new MutationObserver(paint);
    if (root) seen.observe(root, { childList: true, subtree: true });
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
      CSS.highlights.delete("theoria-note");
    };
  }, [notes, lesson]);
}

/** Offers "Highlight" and "Note" beside words that are selected in a lesson. */
export function SelectionTools({
  learner,
  lesson,
}: {
  readonly learner: Learner;
  readonly lesson: string;
}) {
  const [chosen, setChosen] = useState<Chosen>();
  const [writing, setWriting] = useState<Chosen>();
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const selection = getSelection();
        const range =
          selection?.rangeCount && !selection.isCollapsed
            ? selection.getRangeAt(0)
            : undefined;
        const inside = range?.commonAncestorContainer;
        const element =
          inside instanceof Element ? inside : inside?.parentElement;
        if (
          !range ||
          !element?.closest(".reader-lesson") ||
          element.closest(".reader-notes, textarea, input")
        ) {
          setChosen(undefined);
          return;
        }
        const quote = spoken(range);
        if (quote.length < 2 || quote.length > 2000) {
          setChosen(undefined);
          return;
        }
        const activity = element
          .closest(".reader-activity")
          ?.id.replace(`place-${lesson}:`, "");
        setChosen({
          quote,
          ...(activity ? { activity } : {}),
          at: range.getBoundingClientRect(),
        });
      }, 200);
    };
    document.addEventListener("selectionchange", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", look);
    };
  }, [lesson]);
  // Placed through the element, because the page's policy allows no style attributes in markup.
  useEffect(() => {
    if (!bar.current || !chosen) return;
    const box = bar.current.getBoundingClientRect();
    const below = chosen.at.bottom + 10;
    const top =
      below + box.height > innerHeight - 8
        ? Math.max(8, chosen.at.top - box.height - 10)
        : below;
    const left = Math.min(
      Math.max(8, chosen.at.left + chosen.at.width / 2 - box.width / 2),
      innerWidth - box.width - 8,
    );
    bar.current.style.setProperty("top", `${top}px`);
    bar.current.style.setProperty("left", `${left}px`);
  }, [chosen]);
  const save = (what: Chosen, text: string) => {
    const note: Note = {
      lesson,
      ...(what.activity ? { activity: what.activity } : {}),
      quote: what.quote,
      ...(text.trim() ? { text: text.trim() } : {}),
      at: Date.now(),
    };
    learner.patch({
      notes: { ...learner.view().progress.notes, [newId()]: note },
    });
    getSelection()?.removeAllRanges();
    setChosen(undefined);
    setWriting(undefined);
  };
  return (
    <>
      {chosen && !writing ? (
        <div
          className="selection-tools"
          ref={bar}
          role="toolbar"
          aria-label="Selected text"
          onPointerDown={(event) => event.preventDefault()}
        >
          <button type="button" onClick={() => save(chosen, "")}>
            Highlight
          </button>
          <button type="button" onClick={() => setWriting(chosen)}>
            Note
          </button>
        </div>
      ) : null}
      {writing ? (
        <NoteDialog
          quote={writing.quote}
          onClose={() => setWriting(undefined)}
          onSave={(text) => save(writing, text)}
        />
      ) : null}
    </>
  );
}

function NoteDialog({
  quote,
  text = "",
  onSave,
  onClose,
}: {
  readonly quote?: string | undefined;
  readonly text?: string | undefined;
  readonly onSave: (text: string) => void;
  readonly onClose: () => void;
}) {
  const [value, setValue] = useState(text);
  const id = useId();
  return (
    <Dialog
      title={text ? "Edit note" : "Add a note"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!value.trim() && !quote}
            onClick={() => onSave(value)}
          >
            Save
          </Button>
        </>
      }
    >
      {quote ? <blockquote className="note-quote">{quote}</blockquote> : null}
      <label className="ui-field" htmlFor={id}>
        <span className="ui-label">Note</span>
        <textarea
          id={id}
          className="ui-textarea"
          rows={5}
          autoFocus
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
    </Dialog>
  );
}

/** The notes of a lesson, below it. */
export function LessonNotes({
  learner,
  notes,
  lesson,
}: {
  readonly learner: Learner;
  readonly notes: Progress["notes"];
  readonly lesson: string;
}) {
  const [editing, setEditing] = useState<string>();
  const list = useMemo(
    () =>
      Object.entries(notes)
        .filter(([, note]) => note.lesson === lesson)
        .sort(([, a], [, b]) => a.at - b.at),
    [notes, lesson],
  );
  const write = (id: string, note: Note | undefined) => {
    const next = { ...learner.view().progress.notes };
    if (note) next[id] = note;
    else delete next[id];
    learner.patch({ notes: next });
  };
  const current = editing === undefined ? undefined : notes[editing];
  return (
    <section className="reader-notes" aria-labelledby="notes-heading">
      <div className="reader-notes-head">
        <h2 id="notes-heading">Your notes</h2>
        <Button size="sm" icon="plus" onClick={() => setEditing("")}>
          Add a note
        </Button>
      </div>
      {list.length ? (
        <ul>
          {list.map(([id, note]) => (
            <li key={id}>
              <div>
                {note.quote ? (
                  <button
                    type="button"
                    className="note-quote"
                    onClick={() => {
                      const root = document.querySelector(".reader-lesson");
                      const range = root && findQuote(root, note.quote!);
                      range?.startContainer.parentElement?.scrollIntoView({
                        block: "center",
                      });
                    }}
                  >
                    {note.quote}
                  </button>
                ) : null}
                {note.text ? <p>{note.text}</p> : null}
              </div>
              <IconButton
                icon="edit"
                label="Edit this note"
                onClick={() => setEditing(id)}
              />
              <IconButton
                icon="trash"
                label="Delete this note"
                onClick={() => write(id, undefined)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="ui-hint">
          Select words in the lesson to highlight them or write something beside
          them.
        </p>
      )}
      {editing !== undefined ? (
        <NoteDialog
          quote={current?.quote}
          text={current?.text}
          onClose={() => setEditing(undefined)}
          onSave={(text) => {
            const { text: _old, ...rest } = current ?? {
              lesson,
              at: Date.now(),
            };
            void _old;
            write(editing || newId(), {
              ...rest,
              ...(text.trim() ? { text: text.trim() } : {}),
            });
            setEditing(undefined);
          }}
        />
      ) : null}
    </section>
  );
}
