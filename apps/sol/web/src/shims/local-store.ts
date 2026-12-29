/**
 * The storage the shared Studio expects. Drafts live with the Theoria program and not in the browser, so the same draft
 * opens on every device. The library and the learner's records have their own pages here and are not offered.
 */
import { draftFromResult } from "@theoria/authoring";
import {
  draftId,
  type DraftId,
  type DraftSourceFile,
  type PackageDraft,
} from "@theoria/package-model";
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

// The revision this page's copy came from. A draft that moved on elsewhere is not overwritten.
const revisions = new Map<string, number>();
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
  revisions.set(id, stored.revision);
  if (stored.original) originals.set(id, stored.original);
  if (stored.doc)
    return { ...stored.doc, id: draftId(id), sourceFiles } as PackageDraft;
  // Written by an action (sol do) and never opened here.
  const result = await new WorkerMcfEngine().execute({
    type: "request",
    requestId: crypto.randomUUID(),
    operation: "inspect",
    input: { type: "directory", name: stored.title, files: sourceFiles },
  });
  if (result.status === "ok")
    return { ...draftFromResult(result, { id, imported: true }), sourceFiles };
  const at = new Date(stored.updated).toISOString();
  return {
    schema: 1,
    id: draftId(id),
    title: stored.title,
    kind: stored.kind,
    mcf: "1.1",
    createdAt: new Date(stored.created).toISOString(),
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
  };
}

let writing: Promise<unknown> = Promise.resolve();

async function save(draft: PackageDraft): Promise<void> {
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
  const revision = revisions.get(draft.id);
  const response = await request(
    `/x/drafts/${enc(draft.id)}${revision === undefined ? "" : `?revision=${revision}`}`,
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
    if (reason instanceof ApiError && reason.code === "conflict")
      throw new Error(
        "This draft was changed somewhere else, so this change was not saved. Copy what you need and open the draft again.",
      );
    throw reason;
  });
  const saved = (await response.json()) as { revision: number };
  revisions.set(draft.id, saved.revision);
}

export const drafts = {
  list: () => act<DraftRow[]>("draft.list"),
  get: (id: DraftId) => open(id),
  /** One after the other: two saves on their way at once would look like two places changing the draft. */
  put: (draft: PackageDraft): Promise<void> => {
    const next = writing.then(() => save(draft));
    writing = next.catch(() => {});
    return next;
  },
  delete: async (id: DraftId) => {
    await act("draft.remove", { draft: id });
  },
};

/** Named as the shared components know it. */
export class IndexedDbLocalStore {
  readonly drafts = drafts;
}

export type SyncCategory = "draft";
