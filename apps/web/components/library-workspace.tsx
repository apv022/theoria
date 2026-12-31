"use client";

import { WorkerMcfEngine } from "@theoria/mcf-browser";
import { IndexedDbLocalStore } from "@theoria/local-store";
import {
  type LearnerProgress,
  type LibraryEntry,
  mcfVersionName,
} from "@theoria/package-model";
import { localPackageId, toReaderStructure } from "@theoria/reader";
import { Button, LinkButton, Notice, Status } from "@theoria/ui";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  parseLearnerBackup,
  restoreLearnerBackup,
  type LearnerBackupRecord,
} from "@theoria/sync";
import { downloadLearnerBackup } from "../lib/learner-backup";
import {
  diagnosticText,
  isQuotaError,
  packageCover,
  planCarryOver,
  workedOnVersion,
} from "../lib/library";
import { SyncStatus } from "./sync-status";
import { PackageCover } from "./package-cover";

const store =
  typeof indexedDB === "undefined" ? undefined : new IndexedDbLocalStore();

class ImportProblem extends Error {}

const download = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

export function LibraryWorkspace() {
  const engine = useMemo(() => new WorkerMcfEngine(), []);
  const [entries, setEntries] = useState<readonly LibraryEntry[]>([]);
  const [progress, setProgress] = useState<
    Readonly<Record<string, LearnerProgress>>
  >({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [corrupt, setCorrupt] = useState<Readonly<Record<string, string>>>({});
  const [coverUrls, setCoverUrls] = useState<Readonly<Record<string, string>>>(
    {},
  );

  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  // Packages whose file was read before, and the pictures made from them.
  const inspected = useRef(new Set<string>());
  const urls = useRef<string[]>([]);

  const refresh = useCallback(async () => {
    if (!store) {
      setError("IndexedDB is unavailable or blocked in this browser.");
      setLoading(false);
      return;
    }
    try {
      const list = await store.library.list();
      const progressValues = await Promise.all(
        list.map(
          async (entry) =>
            [
              entry.packageId,
              await store.progress.get(entry.packageId),
            ] as const,
        ),
      );
      const savedProgress: Record<string, LearnerProgress> = {};
      for (const [id, value] of progressValues) {
        if (value) savedProgress[id] = value;
      }
      setEntries(
        [...list].sort((a, b) => {
          const left = a.lastOpenedAt ?? a.addedAt;
          const right = b.lastOpenedAt ?? b.addedAt;
          return right.localeCompare(left);
        }),
      );
      setProgress(savedProgress);
      setError(undefined);
      setLoading(false);
      // Course files are only read for their covers, after the list is on the page.
      for (const entry of list) {
        const id = entry.packageId;
        if (inspected.current.has(id)) continue;
        inspected.current.add(id);
        try {
          const source = await store.resolveLibrarySource(entry);
          setCorrupt((value) => {
            const { [id]: _repaired, ...others } = value;
            void _repaired;
            return others;
          });
          const cover = await packageCover(source.archive);
          if (!cover) continue;
          const url = URL.createObjectURL(cover);
          urls.current.push(url);
          setCoverUrls((value) => ({ ...value, [id]: url }));
        } catch (reason) {
          inspected.current.delete(id);
          setCorrupt((value) => ({
            ...value,
            [id]:
              reason instanceof Error
                ? reason.message
                : "Corrupt local record.",
          }));
        }
      }
    } catch {
      setError(
        "This browser’s library could not be opened. Retry, or check that site storage is allowed.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void engine.initialize();
    void refresh();
    return () => engine.dispose();
  }, [engine, refresh]);

  useEffect(() => {
    const seen = inspected.current;
    const made = urls.current;
    // Something can be added or answered in another tab.
    const back = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      seen.clear();
      made.splice(0).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [refresh]);

  /** Adds one course file. Returns its title, or throws what went wrong. */
  const addCourse = async (
    localStore: IndexedDbLocalStore,
    file: File,
  ): Promise<{ readonly title: string; readonly known: boolean }> => {
    const result = await engine.execute({
      type: "request",
      requestId: crypto.randomUUID(),
      operation: "validate",
      input: {
        type: "archive",
        name: file.name,
        bytes: await file.arrayBuffer(),
      },
    });
    if (result.status !== "ok")
      throw new ImportProblem(
        result.status === "error"
          ? `${file.name} is not a valid course file.\n${diagnosticText(result.diagnostics)}`
          : result.status === "unsupported"
            ? `${file.name}: ${result.reason}`
            : "Import was cancelled.",
      );
    const manifest = result.summary.manifest;
    if (!toReaderStructure(result.readerPackage))
      throw new ImportProblem(
        `${file.name}: ${manifest.kind} packages validate, but cannot be opened in the learner.`,
      );
    const id = localPackageId(
      manifest.id,
      manifest.version,
      result.summary.sourceChecksum,
    );
    const known = await localStore.library.get(id);
    const timestamp = new Date().toISOString();
    try {
      await localStore.packages.put({
        id,
        manifest,
        archive: new Blob([result.sourceArchive], { type: "application/zip" }),
        sourceFilename: file.name,
        sourceChecksum: result.summary.sourceChecksum,
        archiveSize: result.summary.sourceSize,
        importedAt: timestamp,
        validation: result.validation,
      });
      await localStore.library.put({
        packageId: id,
        title: manifest.title,
        packageKind: manifest.kind,
        mcfVersion: manifest.mcf,
        version: manifest.version,
        addedAt: known?.addedAt ?? timestamp,
        ...(known?.lastOpenedAt ? { lastOpenedAt: known.lastOpenedAt } : {}),
        origin: known?.origin ?? "imported",
        source: { type: "package", packageRecordId: id },
      });
    } catch (reason) {
      throw new ImportProblem(
        isQuotaError(reason)
          ? `${file.name}: browser storage quota was exceeded. Remove another local package and try again.`
          : `${file.name} could not be saved. The file itself is unchanged.`,
      );
    }
    return { title: manifest.title, known: Boolean(known) };
  };

  const importFiles = async (files: readonly File[]) => {
    if (!files.length || !store || busy) return;
    setBusy(true);
    setError(undefined);
    const added: string[] = [];
    const known: string[] = [];
    const problems: string[] = [];
    try {
      const worker = await engine.initialize();
      if (worker.status !== "ready")
        throw new ImportProblem(
          worker.status === "unsupported"
            ? worker.reason
            : worker.status === "fatal"
              ? worker.message
              : "The browser MCF engine could not start.",
        );
      for (const [index, file] of files.entries()) {
        setMessage(
          files.length === 1
            ? "Validating package in the browser…"
            : `Validating ${file.name} (${index + 1} of ${files.length})…`,
        );
        try {
          const result = await addCourse(store, file);
          (result.known ? known : added).push(result.title);
        } catch (reason) {
          problems.push(
            reason instanceof ImportProblem
              ? reason.message
              : `${file.name} could not be read.`,
          );
        }
      }
    } catch (reason) {
      problems.push(
        reason instanceof Error ? reason.message : "The import failed.",
      );
    }
    const text = [
      ...(added.length === 1
        ? [`${added[0]} was added to this browser.`]
        : added.length
          ? [
              `${added.length} courses were added to this browser: ${added.join(", ")}.`,
            ]
          : []),
      ...known.map((title) => `${title} was in this library already.`),
    ].join(" ");
    if (added.length) void navigator.storage?.persist?.();
    await refresh();
    setMessage(text || undefined);
    if (problems.length) setError(problems.join("\n"));
    setBusy(false);
  };

  const bringOver = async (from: LibraryEntry, to: LibraryEntry) => {
    if (!store) return;
    setBusy(true);
    setError(undefined);
    try {
      const plan = await planCarryOver(store, engine, from, to);
      const answers = (count: number) =>
        `${count} answer${count === 1 ? "" : "s"}`;
      if (
        !confirm(
          `Bring ${answers(plan.kept)} from version ${from.version} to version ${to.version}?${plan.left ? ` ${answers(plan.left)} will stay behind, because the question was changed or is gone.` : ""} Version ${from.version} keeps everything.`,
        )
      )
        return;
      await plan.save();
      setMessage(
        `${answers(plan.kept)} from version ${from.version} ${plan.kept === 1 ? "is" : "are"} now in version ${to.version}.`,
      );
      await refresh();
    } catch (reason) {
      setError(
        isQuotaError(reason)
          ? "Browser storage quota was exceeded. Remove another local package and try again."
          : reason instanceof Error
            ? reason.message
            : "The answers could not be brought over.",
      );
    } finally {
      setBusy(false);
    }
  };

  const backUp = async () => {
    if (!store) return;
    const titles = new Map(entries.map((item) => [item.packageId, item.title]));
    const records = (await store.progress.list()).map(
      (value): LearnerBackupRecord => {
        const title = titles.get(value.packageId);
        return { ...(title ? { title } : {}), progress: value };
      },
    );
    downloadLearnerBackup(records);
    setMessage(
      `Saved the learning data of ${records.length} course${records.length === 1 ? "" : "s"} to a file. The course files are not in it.`,
    );
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !store) return;
    setError(undefined);
    try {
      const ids = await restoreLearnerBackup(
        store,
        parseLearnerBackup(await file.text()),
      );
      const missing = ids.filter(
        (id) => !entries.some((item) => item.packageId === id),
      ).length;
      setMessage(
        `Restored the learning data of ${ids.length} course${ids.length === 1 ? "" : "s"}.${missing ? ` ${missing} of them ${missing === 1 ? "is" : "are"} not in this library; add the same course file to go on.` : ""}`,
      );
      await refresh();
    } catch (reason) {
      setMessage(undefined);
      setError(
        isQuotaError(reason)
          ? "Browser storage quota was exceeded. Remove another local package and try again."
          : reason instanceof Error
            ? reason.message
            : "The backup could not be read.",
      );
    }
  };

  const restart = async (entry: LibraryEntry) => {
    if (
      !store ||
      !confirm(
        `Restart ${entry.title}? Saved responses and progress will be removed.`,
      )
    )
      return;
    await store.progress.delete(entry.packageId);
    await refresh();
  };

  const remove = async (entry: LibraryEntry) => {
    if (
      !store ||
      !confirm(`Remove ${entry.title} and its learning data from this browser?`)
    )
      return;
    await store.removeLearningPackage(entry);
    await refresh();
  };

  const exportSource = async (entry: LibraryEntry) => {
    if (!store) return;
    try {
      const source = await store.resolveLibrarySource(entry);
      download(source.archive, `${entry.packageId}.mcf.zip`);
    } catch {
      setError(
        "The saved package source is unavailable. Remove the damaged record or import the source again.",
      );
    }
  };

  const exportCompiled = async (entry: LibraryEntry) => {
    if (!store) return;
    try {
      const source = await store.resolveLibrarySource(entry);
      if (source.compiledArtifact)
        download(source.compiledArtifact, `${entry.packageId}-compiled.zip`);
    } catch {
      setError(
        "The compiled artifact is unavailable. Recompile the source package to recover it.",
      );
    }
  };

  const words = search.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const last = entries
    .filter(
      (e) =>
        progress[e.packageId] &&
        !progress[e.packageId]?.completedAt &&
        !corrupt[e.packageId],
    )
    .sort((a, b) =>
      progress[b.packageId]!.updatedAt.localeCompare(
        progress[a.packageId]!.updatedAt,
      ),
    )[0];
  const shown = entries.filter((entry) => {
    const state = progress[entry.packageId];
    if (
      filter !== "All" &&
      filter !==
        (state?.completedAt
          ? "Complete"
          : state
            ? "In progress"
            : "Not started")
    )
      return false;
    const text =
      `${entry.title} ${entry.packageKind} v${entry.version}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <div className="page-wrap library-page">
      <header className="page-heading split-heading">
        <div>
          <p className="section-label">Learning workspace</p>
          <h1>Your library</h1>
        </div>
        <div className="library-import">
          <Status tone="positive">Stored on this device</Status>
          <label className="button">
            {busy ? "Importing…" : "Import course file"}
            <input
              type="file"
              accept=".mcf.zip,application/zip"
              multiple
              disabled={busy}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = "";
                void importFiles(files);
              }}
            />
          </label>
        </div>
      </header>

      {message ? (
        <p className="library-message" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <div className="storage-error" role="alert">
          <strong>That didn’t work</strong>
          <p className="error-lines">{error}</p>
          <Button className="button-secondary" onClick={() => void refresh()}>
            Retry
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="empty-state" aria-busy="true">
          <h2>Opening this browser’s library…</h2>
        </div>
      ) : entries.length ? (
        <>
          {last && !search && filter === "All" ? (
            <section className="resume-panel">
              <div>
                <p>Pick up where you left off</p>
                <strong>{last.title}</strong>
              </div>
              <LinkButton href={`/read/${encodeURIComponent(last.packageId)}`}>
                Resume →
              </LinkButton>
            </section>
          ) : null}
          {entries.length > 1 || search || filter !== "All" ? (
            <div className="shelf-tools">
              <div
                className="shelf-filters"
                role="group"
                aria-label="Filter courses"
              >
                {["All", "In progress", "Not started", "Complete"].map(
                  (label) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={filter === label}
                      onClick={() => setFilter(label)}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
              <div className="library-search">
                <label className="field">
                  <span className="sr-only">Search your library</span>
                  <input
                    type="search"
                    placeholder="Search your library"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                <p role="status">
                  {words.length || filter !== "All"
                    ? `${shown.length} of ${entries.length} courses`
                    : `${entries.length} courses`}
                </p>
              </div>
            </div>
          ) : null}
          {shown.length ? null : (
            <p className="library-message">
              <span>
                {filter === "All"
                  ? "No course in your library has these words."
                  : "No courses match these filters."}
              </span>{" "}
              <button
                type="button"
                onClick={() => {
                  setFilter("All");
                  setSearch("");
                }}
              >
                Show all
              </button>
            </p>
          )}
          <div className="library-grid" hidden={!shown.length}>
            {shown.map((entry) => {
              const state = progress[entry.packageId];
              const percentage = state
                ? Math.round(
                    (Object.values(state.lessons).filter(Boolean).length /
                      Math.max(1, Object.keys(state.lessons).length)) *
                      100,
                  )
                : 0;
              const lesson = state?.currentLessonId;
              const earlier = workedOnVersion(entry, entries, progress);
              return (
                <article className="library-card" key={entry.packageId}>
                  <div className="library-card-top">
                    <PackageCover
                      className="library-card-cover"
                      src={coverUrls[entry.packageId]}
                      title={entry.title}
                      kind={entry.packageKind}
                      stableId={entry.packageId}
                    />
                    <Status tone={state?.completedAt ? "positive" : "neutral"}>
                      {state?.completedAt
                        ? "Complete"
                        : state
                          ? percentage
                            ? `${percentage}%`
                            : "Started"
                          : "Not started"}
                    </Status>
                    <SyncStatus category="library" stableId={entry.packageId} />
                  </div>
                  <p>
                    {entry.packageKind} · Format{" "}
                    {mcfVersionName(entry.mcfVersion)} · v{entry.version}
                  </p>
                  <h2>{entry.title}</h2>
                  <div className="library-progress" aria-hidden="true">
                    <i style={{ width: `${percentage}%` }} />
                  </div>
                  {corrupt[entry.packageId] ? (
                    <div className="corrupt-record" role="alert">
                      <strong>Saved package data is unavailable.</strong>
                      <p>
                        Import the source again, or remove this damaged record.
                      </p>
                      <details>
                        <summary>Technical details</summary>
                        <code>{corrupt[entry.packageId]}</code>
                      </details>
                      <Button
                        className="button-danger"
                        onClick={() => void remove(entry)}
                      >
                        Remove damaged record
                      </Button>
                    </div>
                  ) : (
                    <LinkButton
                      href={
                        lesson
                          ? `/read/${encodeURIComponent(entry.packageId)}/${encodeURIComponent(lesson)}`
                          : `/read/${encodeURIComponent(entry.packageId)}`
                      }
                    >
                      {state ? "Continue learning" : "Start learning"}
                    </LinkButton>
                  )}
                  {earlier && !corrupt[entry.packageId] ? (
                    <div className="library-carry">
                      <p>
                        You have answers in{" "}
                        {earlier.version === entry.version
                          ? "another copy of this version"
                          : `version ${earlier.version}`}
                        .
                      </p>
                      <Button
                        className="button-secondary"
                        disabled={busy}
                        onClick={() => void bringOver(earlier, entry)}
                      >
                        Bring them over
                      </Button>
                    </div>
                  ) : null}
                  <details className="library-actions">
                    <summary>Package actions</summary>
                    <Button
                      className="button-secondary"
                      onClick={() => void exportSource(entry)}
                    >
                      Export source
                    </Button>
                    {entry.source.type === "compilation" ? (
                      <Button
                        className="button-secondary"
                        onClick={() => void exportCompiled(entry)}
                      >
                        Export compiled
                      </Button>
                    ) : null}
                    <Button
                      className="button-secondary"
                      onClick={() => void restart(entry)}
                    >
                      Restart progress
                    </Button>
                    <Button
                      className="button-danger"
                      onClick={() => void remove(entry)}
                    >
                      Remove package
                    </Button>
                  </details>
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <div className="empty-state">
          <span className="empty-mark" aria-hidden="true">
            ⌁
          </span>
          <h2>Your shelf is ready.</h2>
          <p>
            Explore a course to start learning, or import a compatible course
            file already on this device.
          </p>
          <div className="actions empty-state-actions">
            <LinkButton href="/explore">Explore courses</LinkButton>
            <LinkButton href="/studio?tool=compiler" secondary>
              Open import tools
            </LinkButton>
          </div>
        </div>
      )}

      <section className="learning-backup" aria-labelledby="learning-backup">
        <h2 id="learning-backup">Your learning data</h2>
        <p>
          Answers, scores, bookmarks and reviews are kept in this browser. A
          browser can clear its storage, so save a copy now and then.
        </p>
        <div className="actions">
          <Button
            className="button-secondary"
            onClick={() =>
              void backUp().catch(() =>
                setError("The learning data could not be read."),
              )
            }
          >
            Back up learning data
          </Button>
          <label className="button button-secondary">
            Restore a backup
            <input
              type="file"
              accept="application/json,.json"
              onChange={(event) => void restore(event)}
            />
          </label>
        </div>
      </section>

      <Notice title="Package data and progress stay separate">
        Removing or exporting a package is distinct from restarting responses
        and completion. Accounts are not required; future synchronization can
        build on these local records.
      </Notice>
    </div>
  );
}
