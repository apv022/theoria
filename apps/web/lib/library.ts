import type { IndexedDbLocalStore } from "@theoria/local-store";
import { extractArchiveFile, type WorkerMcfEngine } from "@theoria/mcf-browser";
import {
  mergeProgress,
  type LearnerProgress,
  type LibraryEntry,
  type ValidationDiagnostic,
} from "@theoria/package-model";
import { carryUnchanged, toReaderStructure } from "@theoria/reader";

const hasWork = (value: LearnerProgress | undefined): boolean =>
  value !== undefined &&
  [
    value.questions,
    value.manualCompletions,
    value.assignmentSubmissions,
    value.assignmentDrafts ?? {},
  ].some((items) => Object.keys(items).length > 0);

const courseOf = (entry: LibraryEntry): string =>
  entry.packageId.slice(0, entry.packageId.lastIndexOf("@"));

/** The version of this course that was worked on last, when this one has no answers yet. */
export function workedOnVersion(
  entry: LibraryEntry,
  entries: readonly LibraryEntry[],
  progress: Readonly<Record<string, LearnerProgress>>,
): LibraryEntry | undefined {
  if (hasWork(progress[entry.packageId])) return undefined;
  return entries
    .filter(
      (item) =>
        item.packageId !== entry.packageId &&
        courseOf(item) === courseOf(entry) &&
        hasWork(progress[item.packageId]),
    )
    .sort((left, right) =>
      progress[right.packageId]!.updatedAt.localeCompare(
        progress[left.packageId]!.updatedAt,
      ),
    )[0];
}

/** Works out what `from` can hand over to `to`. Nothing is stored until `save` is called. */
export async function planCarryOver(
  store: IndexedDbLocalStore,
  engine: WorkerMcfEngine,
  from: LibraryEntry,
  to: LibraryEntry,
): Promise<{
  readonly kept: number;
  readonly left: number;
  readonly save: () => Promise<void>;
}> {
  const open = async (entry: LibraryEntry) => {
    const { archive } = await store.resolveLibrarySource(entry);
    const result = await engine.execute({
      type: "request",
      requestId: crypto.randomUUID(),
      operation: "inspect",
      input: {
        type: "archive",
        name: `${entry.packageId}.mcf.zip`,
        bytes: await archive.arrayBuffer(),
      },
    });
    const course =
      result.status === "ok"
        ? toReaderStructure(result.readerPackage)
        : undefined;
    if (result.status !== "ok" || !course)
      throw new Error(`Version ${entry.version} could not be read.`);
    return { course, contentId: result.summary.sourceChecksum };
  };
  await engine.initialize();
  const [previous, before, after] = [
    await store.progress.get(from.packageId),
    await open(from),
    await open(to),
  ];
  if (!previous) throw new Error("There is nothing to bring over.");
  const { kept, left, progress } = carryUnchanged(
    previous,
    before.course,
    to.packageId,
    after.contentId,
    after.course,
  );
  return {
    kept,
    left,
    save: async () => {
      await store.progress.update(to.packageId, (current) =>
        current
          ? mergeProgress(current, {
              ...progress,
              resetGeneration: current.resetGeneration ?? 0,
            })
          : progress,
      );
    },
  };
}

/** What went wrong, with the file and line to look at. */
export function diagnosticText(
  diagnostics: readonly ValidationDiagnostic[],
): string {
  const errors = diagnostics.filter((item) => item.severity === "error");
  const shown = (errors.length ? errors : diagnostics)
    .slice(0, 5)
    .map(
      (item) =>
        `${item.file}${item.line ? `:${item.line}` : ""}: ${item.message}`,
    );
  const more = errors.length - shown.length;
  return [
    ...shown,
    ...(more > 0 ? [`and ${more} more problem${more === 1 ? "" : "s"}.`] : []),
  ].join("\n");
}

export const isQuotaError = (reason: unknown): boolean =>
  reason instanceof DOMException &&
  (reason.name === "QuotaExceededError" ||
    reason.name === "NS_ERROR_DOM_QUOTA_REACHED");

const coverTypes: Readonly<Record<string, string>> = {
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

/** The cover picture of a package, read without checking or parsing the course again. */
export async function packageCover(archive: Blob): Promise<Blob | undefined> {
  const bytes = new Uint8Array(await archive.arrayBuffer());
  const manifest = extractArchiveFile(bytes, "manifest.yaml");
  const match =
    manifest &&
    /^cover[ \t]*:[ \t]*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s#"'][^#\n]*))/m.exec(
      new TextDecoder().decode(manifest),
    );
  const path = match && (match[1] ?? match[2] ?? match[3])?.trim();
  const type = path && coverTypes[path.split(".").pop()!.toLowerCase()];
  const picture = type && extractArchiveFile(bytes, path);
  return picture ? new Blob([picture.slice()], { type }) : undefined;
}
