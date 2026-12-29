import { useEffect, useRef, useState } from "react";
import { StudioDraftWorkspace } from "../../../../web/components/studio-draft-workspace";
import {
  StudioHostContext,
  type StudioHost,
  type StudioPreviewProps,
} from "../../../../web/components/studio-host";
import { CompilerReaderPreview } from "../../../../web/components/reader-experience";
import type { EngineResult } from "../../../../../packages/mcf-browser/src/types";
import { act, enc, put, request, type DraftRow } from "../api";
import { anyFile } from "../look";
import { navigate } from "../router";
import Link from "../shims/next-link";
import { drafts } from "../shims/local-store";
import { WorkerMcfEngine } from "../shims/mcf-browser";
import { draftFromResult } from "@theoria/authoring";
import { onChange, refresh, useApp } from "../state";
import {
  ago,
  ask,
  attempt,
  Button,
  complain,
  Dialog,
  Empty,
  Icon,
  More,
  PageHead,
  say,
} from "../parts/ui";

const kinds = [
  ["course", "Course", "Chapters with lessons"],
  ["module", "Module", "A few lessons on one subject"],
  ["lesson", "Lesson", "One lesson by itself"],
] as const;

export function Studio() {
  const { state } = useApp();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  useEffect(() => folder.current?.setAttribute("webkitdirectory", ""), []);
  if (!state) return <main className="page" aria-busy="true" />;
  const open = async (picked: File) => {
    setBusy(true);
    await attempt(async () => {
      const sent = await put<{ file: string }>("/x/file", picked);
      const made = await act<{ path: string }>("draft.create", {
        file: sent.file,
        name: picked.name,
      });
      await refresh();
      navigate(made.path);
    });
    setBusy(false);
  };
  const openFolder = async (picked: readonly File[]) => {
    setBusy(true);
    await attempt(async () => {
      const root = picked[0]!.webkitRelativePath.split("/")[0] || "Folder";
      const result = await new WorkerMcfEngine().execute({
        type: "request",
        requestId: crypto.randomUUID(),
        operation: "inspect",
        input: {
          type: "directory",
          name: root,
          files: await Promise.all(
            picked.map(async (item) => ({
              path: item.webkitRelativePath || item.name,
              bytes: await item.arrayBuffer(),
            })),
          ),
        },
      });
      if (result.status !== "ok")
        throw new Error(
          result.status === "error"
            ? `${root} is not a valid course: ${result.diagnostics[0]?.message ?? "unknown mistake"}`
            : `${root} can't be opened.`,
        );
      const draft = draftFromResult(result, { imported: true, filename: root });
      await drafts.put(draft);
      await refresh();
      navigate(`/studio/${enc(draft.id)}`);
    });
    setBusy(false);
  };
  return (
    <main className="page">
      <PageHead
        title="Studio"
        actions={
          <>
            <Button
              variant="primary"
              icon="plus"
              onClick={() => setCreating(true)}
            >
              New course
            </Button>
            <More
              label="Open something"
              items={[
                {
                  label: "Open a course file",
                  hint: "Also one with mistakes in it",
                  run: () => file.current?.click(),
                },
                {
                  label: "Open a folder",
                  hint: "With a manifest.yaml",
                  run: () => folder.current?.click(),
                },
              ]}
            />
          </>
        }
      >
        Write courses. Drafts stay on your own devices.
      </PageHead>
      <input
        ref={file}
        type="file"
        accept={anyFile ? undefined : ".zip,application/zip"}
        hidden
        data-testid="studio-file"
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) void open(picked);
        }}
      />
      <input
        ref={folder}
        type="file"
        multiple
        hidden
        data-testid="studio-folder"
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = "";
          if (picked.length) void openFolder(picked);
        }}
      />
      {busy ? <progress className="ui-progress" aria-label="Opening" /> : null}
      {state.drafts.length ? (
        <ul className="ui-list" data-variant="grouped" aria-label="Drafts">
          {[...state.drafts]
            .sort((a, b) => b.updated - a.updated)
            .map((draft) => (
              <li key={draft.id}>
                <DraftItem draft={draft} />
              </li>
            ))}
        </ul>
      ) : (
        <Empty title="No drafts yet">
          Start a new course, or open one from your library with “Edit a copy in
          the studio”.
        </Empty>
      )}
      {creating ? <Create onClose={() => setCreating(false)} /> : null}
    </main>
  );
}

function DraftItem({ draft }: { readonly draft: DraftRow }) {
  const path = `/studio/${enc(draft.id)}`;
  return (
    <div className="ui-row">
      <Icon name="edit" />
      <div className="ui-row-main">
        <Link className="ui-row-title" href={path}>
          {draft.title}
        </Link>
        <span className="ui-row-meta">
          {draft.kind}, changed {ago(draft.updated)}
          {draft.copy
            ? ". Changed on two devices at once: this is the other version"
            : ""}
        </span>
      </div>
      <div className="ui-row-actions">
        {draft.valid === "invalid" ? (
          <span className="ui-badge" data-tone="warning">
            Has mistakes
          </span>
        ) : null}
        <More
          label={`Actions for ${draft.title}`}
          items={[
            { label: "Open", run: () => navigate(path) },
            {
              label: "Save as a course file",
              run: () => {
                const link = document.createElement("a");
                link.href = `/x/drafts/${enc(draft.id)}/file`;
                link.download = "";
                link.click();
              },
            },
            {
              label: "Delete",
              run: () =>
                void ask({
                  title: `Delete ${draft.title}?`,
                  body: "The draft is deleted on all your devices. A course that you put in your library from it stays.",
                  confirmLabel: "Delete",
                  tone: "danger",
                }).then(
                  (yes) =>
                    yes &&
                    attempt(async () => {
                      await act("draft.remove", { draft: draft.id });
                      await refresh();
                      say(`${draft.title} is deleted.`);
                    }),
                ),
            },
          ]}
        />
      </div>
    </div>
  );
}

function Create({ onClose }: { readonly onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<string>("course");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const made = await act<{ path: string }>("draft.create", {
        title: title.trim(),
        kind,
      });
      await refresh();
      navigate(made.path);
    } catch (reason) {
      complain(reason);
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="New course"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!title.trim()}
            onClick={() => void create()}
          >
            Create
          </Button>
        </>
      }
    >
      <label className="ui-field">
        <span className="ui-label">Title</span>
        <input
          className="ui-input"
          value={title}
          autoFocus
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void create();
          }}
        />
      </label>
      <fieldset className="ui-fieldset">
        <legend>What is it?</legend>
        {kinds.map(([value, label, hint]) => (
          <label className="ui-choice" key={value}>
            <input
              type="radio"
              name="kind"
              value={value}
              checked={kind === value}
              onChange={() => setKind(value)}
            />
            <span>
              <span className="ui-choice-label">{label}</span>{" "}
              <span className="ui-choice-hint">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}

/** Shows the draft in the reader, as it is now. Answers given here are kept nowhere. */
function Preview({ draft, inspect }: StudioPreviewProps) {
  const [result, setResult] = useState<EngineResult>();
  const run = useRef(inspect);
  run.current = inspect;
  useEffect(() => {
    let current = true;
    setResult(undefined);
    run.current().then(
      (value) => current && setResult(value),
      (reason: unknown) => current && complain(reason),
    );
    return () => {
      current = false;
    };
  }, [draft.revision]);
  if (!result) return <p role="status">Reading the draft</p>;
  if (result.status !== "ok")
    return (
      <Empty title="Not yet">
        {result.status === "error"
          ? "The draft has mistakes in it. Fix what the list says, then look again."
          : "The draft couldn't be read."}
      </Empty>
    );
  return (
    <section className="studio-preview" aria-label="Preview">
      <CompilerReaderPreview
        readerPackage={result.readerPackage}
        sourceFiles={result.sourceFiles}
        sourceChecksum={result.summary.sourceChecksum}
      />
    </section>
  );
}

const host: StudioHost = {
  Preview,
  // Through the program, because Android's WebView can't save a file that only the page has.
  saveFile: (file, name) =>
    void attempt(async () => {
      const kept = await put<{ file: string }>("/x/file", file);
      const link = document.createElement("a");
      link.href = `/x/bytes/${kept.file}?name=${enc(name)}`;
      link.download = name;
      link.click();
    }),
  panelNames: {
    content: "Content",
    figures: "Figures",
    questions: "Questions",
    assets: "Files",
    metadata: "Details",
    source: "Source",
    preview: "Preview",
    publish: "Use it",
  },
};

export function StudioDraft({ id }: { readonly id: string }) {
  const { state } = useApp();
  const [round, setRound] = useState(0);
  const [elsewhere, setElsewhere] = useState(false);
  const row = state?.drafts.find((draft) => draft.id === id);
  const seen = useRef(false);
  if (row) seen.current = true;
  const gone = Boolean(state) && seen.current && !row;
  useEffect(() => {
    document.title = `${row?.title ?? "Draft"} · Studio · Theoria`;
  }, [row?.title]);
  // Leaving a draft sends it to the other devices without waiting.
  useEffect(
    () => () =>
      void request(`/x/drafts/${enc(id)}/close`, { method: "POST" }).catch(
        () => {},
      ),
    [id],
  );
  useEffect(
    () =>
      onChange((change) => {
        if (change.kind === "drafts" && change.remote && change.course === id)
          setElsewhere(true);
      }),
    [id],
  );
  return (
    <main className="studio" id="main">
      <div className="studio-bar">
        <Link className="up" href="/studio">
          <Icon name="arrow-start" /> Studio
        </Link>
      </div>
      {elsewhere && !gone ? (
        <div className="ui-alert" role="alert">
          <p>This draft was changed on another of your devices.</p>
          <Button
            size="sm"
            onClick={() => {
              setElsewhere(false);
              setRound(round + 1);
            }}
          >
            Show that version
          </Button>
        </div>
      ) : null}
      {gone ? (
        <Empty title="This draft was deleted">
          It was deleted on this or another of your devices.
        </Empty>
      ) : (
        <StudioHostContext.Provider value={host}>
          <StudioDraftWorkspace key={`${id} ${round}`} draftId={id} />
        </StudioHostContext.Provider>
      )}
    </main>
  );
}
