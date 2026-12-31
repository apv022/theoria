/**
 * The storage the shared Studio expects. Drafts live with the Theoria program and not in the browser, so the same draft
 * opens on every device. The library and the learner's records have their own pages here and are not offered.
 */
import { draftFromResult } from "@theoria/authoring";
import {
  draftId,
  type DraftSourceFile,
  type PackageDraft,
} from "@theoria/package-model";
import type { DraftStore } from "@theoria/local-store";
import { ApiError, enc, get, request, type DraftRow } from "../api";
import { act } from "../api";
import { keepFiles, WorkerMcfEngine } from "./mcf-browser";

interface StoredFile {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly kind?: "text" | "binary";
  readonly mediaType?: string;
}

interface StoredDraft {
  readonly id: string;
  readonly title: string;
  readonly kind: PackageDraft["kind"];
  readonly created: number;
  readonly updated: number;
  readonly revision: number;
  readonly doc?: Omit<PackageDraft, "sourceFiles" | "originalSourceArchive">;
  readonly files: readonly StoredFile[] | null;
  readonly original?: string;
}

// What the program calls the state a page's copy came from. The copy itself is known by its time and number, so a copy
// that was read later and not shown can't let an older one overwrite it.
const revisions = new Map<string, number>();
/** The newest state of each draft that this page read or wrote. */
const heads = new Map<string, number>();
const copyOf = (draft: PackageDraft): string =>
  `${draft.id} ${draft.updatedAt} ${draft.revision}`;
const originals = new Map<string, string>();

const bytes = async (sum: string): Promise<ArrayBuffer> =>
  (await request(`/x/bytes/${sum}`)).arrayBuffer();

async function open(id: string): Promise<PackageDraft | undefined> {
  let stored: StoredDraft;
  try {
    stored = await get<StoredDraft>(`/x/drafts/${enc(id)}`);
  } catch (reason) {
    if (reason instanceof ApiError && reason.code === "not_found")
      return undefined;
    throw reason;
  }
  const listed = stored.files ?? [];
  const sourceFiles: DraftSourceFile[] = new Array<DraftSourceFile>(
    listed.length,
  );
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let index = next++; index < listed.length; index = next++) {
        const file = listed[index]!;
        sourceFiles[index] = {
          path: file.path,
          kind: file.kind ?? "binary",
          bytes: await bytes(file.sha256),
          ...(file.mediaType ? { mediaType: file.mediaType } : {}),
          checksum: file.sha256,
        };
      }
    }),
  );
  const known = (draft: PackageDraft): PackageDraft => {
    revisions.set(copyOf(draft), stored.revision);
    heads.set(id, stored.revision);
    return draft;
  };
  if (stored.original) originals.set(id, stored.original);
  if (stored.doc)
    return known({
      ...stored.doc,
      id: draftId(id),
      sourceFiles,
    } as PackageDraft);
  // Written by an action (sol do) and never opened here.
  const result = await new WorkerMcfEngine().execute({
    type: "request",
    requestId: crypto.randomUUID(),
    operation: "inspect",
    input: { type: "directory", name: stored.title, files: sourceFiles },
  });
  // The same every time it is read, so the studio sees when it changed.
  const at = new Date(stored.updated).toISOString();
  const createdAt = new Date(stored.created).toISOString();
  if (result.status === "ok")
    return known({
      // What "New course" made is written by the forms. A file that was opened, or text from a terminal, stays as it is
      // until its author says otherwise.
      ...draftFromResult(result, {
        id,
        imported: Boolean(stored.original) || stored.revision > 1,
      }),
      sourceFiles,
      createdAt,
      updatedAt: at,
    });
  return known({
    schema: 1,
    id: draftId(id),
    title: stored.title,
    kind: stored.kind,
    mcf: "1.1",
    createdAt,
    updatedAt: at,
    revision: 0,
    sourceFiles,
    sourceMode: "source-edited",
    visualEditing: "source-only",
    editor: { section: "source", previewSize: "desktop" },
    commands: [],
    validation: {
      state: "invalid",
      diagnostics: result.status === "cancelled" ? [] : result.diagnostics,
      checkedAt: at,
    },
  });
}

let writing: Promise<unknown> = Promise.resolve();

/** Stores a draft and answers whether it did: not when it moved on from `base` meanwhile. */
async function save(
  draft: PackageDraft,
  base: number | undefined,
): Promise<boolean> {
  const { sourceFiles, originalSourceArchive, ...doc } = draft;
  const kept = await keepFiles(sourceFiles);
  let original = originals.get(draft.id);
  if (!original && originalSourceArchive) {
    const sent = await keepFiles([
      { path: "original", bytes: await originalSourceArchive.arrayBuffer() },
    ]);
    original = sent[0]!.sha256;
    originals.set(draft.id, original);
  }
  const response = await request(
    `/x/drafts/${enc(draft.id)}${base === undefined ? "" : `?revision=${base}`}`,
    {
      method: "PUT",
      body: JSON.stringify({
        title: draft.title,
        kind: draft.kind,
        valid: draft.validation.state,
        doc,
        files: kept.map((file, index) => ({
          path: file.path,
          sha256: file.sha256,
          size: file.size,
          kind: sourceFiles[index]!.kind,
          ...(sourceFiles[index]!.mediaType
            ? { mediaType: sourceFiles[index]!.mediaType }
            : {}),
        })),
        ...(original ? { original } : {}),
      }),
    },
  ).catch((reason: unknown) => {
    if (reason instanceof ApiError && reason.code === "conflict") return;
    throw reason;
  });
  if (!response) return false;
  const { revision } = (await response.json()) as { revision: number };
  // Every copy this page made its change on is now part of what is stored.
  if (base !== undefined)
    for (const [copy, value] of revisions)
      if (value === base && copy.startsWith(`${draft.id} `))
        revisions.set(copy, revision);
  revisions.set(copyOf(draft), revision);
  heads.set(draft.id, revision);
  return true;
}

/** One after the other: two saves on their way at once would look like two places changing the draft. */
const queued = <T>(run: () => Promise<T>): Promise<T> => {
  const next = writing.then(run);
  writing = next.catch(() => {});
  return next;
};

export const drafts = {
  list: () => act<DraftRow[]>("draft.list"),
  get: (id) => open(id),
  put: (draft) =>
    queued(async () => {
      if (!(await save(draft, heads.get(draft.id))))
        throw new Error(
          "This draft was changed somewhere else, so this change was not saved. Copy what you need and open the draft again.",
        );
    }),
  putIfUnchanged: (draft, known) =>
    queued(() => save(draft, revisions.get(copyOf(known)) ?? 0)),
  delete: async (id) => {
    await act("draft.remove", { draft: id });
  },
} satisfies Omit<DraftStore, "list"> & {
  list(): Promise<readonly DraftRow[]>;
};

/** Named as the shared components know it. */
export class IndexedDbLocalStore {
  readonly drafts = drafts;
}

export type SyncCategory = "draft";
