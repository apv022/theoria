"use client";

import { WorkerMcfEngine } from "@theoria/mcf-browser";
import { IndexedDbLocalStore } from "@theoria/local-store";
import {
  type LearnerProgress,
  type LibraryEntry,
} from "@theoria/package-model";
import { localPackageId, toReaderStructure } from "@theoria/reader";
import { Button, LinkButton, Notice, Status } from "@theoria/ui";
import {
  useCallback,
  useEffect,
  useMemo,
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
  carryOverProgress,
  diagnosticText,
  isQuotaError,
  packageCover,
} from "../lib/library";
import { SyncStatus } from "./sync-status";
import { PackageCover } from "./package-cover";

const store =
  typeof indexedDB === "undefined" ? undefined : new IndexedDbLocalStore();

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
      const failures: Record<string, string> = {};
      const nextCovers: Record<string, string> = {};
      for (const entry of list) {
        try {
          const source = await store.resolveLibrarySource(entry);
          const cover = await packageCover(source.archive);
          if (cover) nextCovers[entry.packageId] = URL.createObjectURL(cover);
        } catch (reason) {
          failures[entry.packageId] =
            reason instanceof Error ? reason.message : "Corrupt local record.";
        }
      }
      setCoverUrls((previous) => {
        Object.values(previous).forEach((url) => URL.revokeObjectURL(url));
        return nextCovers;
      });
      setEntries(
        [...list].sort((a, b) => {
          const left = a.lastOpenedAt ?? a.addedAt;
          const right = b.lastOpenedAt ?? b.addedAt;
          return right.localeCompare(left);
        }),
      );
      const savedProgress: Record<string, LearnerProgress> = {};
      for (const [id, value] of progressValues) {
        if (value) savedProgress[id] = value;
      }
      setProgress(savedProgress);
      setCorrupt(failures);
      setError(undefined);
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

  useEffect(
    () => () =>
      Object.values(coverUrls).forEach((url) => URL.revokeObjectURL(url)),
    [coverUrls],
  );

  const importArchive = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !store) return;
    setBusy(true);
    setError(undefined);
    setMessage("Validating package in the browser…");
    const worker = await engine.initialize();
    if (worker.status !== "ready") {
      setError(
        worker.status === "unsupported"
          ? worker.reason
          : worker.status === "fatal"
            ? worker.message
            : "The browser MCF engine could not start.",
      );
      setBusy(false);
      setMessage(undefined);
      return;
    }
    const requestId = crypto.randomUUID();
    const result = await engine.execute({
      type: "request",
      requestId,
      operation: "validate",
      input: {
        type: "archive",
        name: file.name,
        bytes: await file.arrayBuffer(),
      },
    });
    if (result.status !== "ok") {
      setError(
        result.status === "error"
          ? `${file.name} is not a valid course file.\n${diagnosticText(result.diagnostics)}`
          : result.status === "unsupported"
            ? result.reason
            : "Import was cancelled.",
      );
      setBusy(false);
      setMessage(undefined);
      return;
    }
    const course = toReaderStructure(result.readerPackage);
    if (!course) {
      setError(
        `${result.summary.manifest.kind} packages validate, but cannot be opened in the learner.`,
      );
      setBusy(false);
      setMessage(undefined);
      return;
    }
    const manifest = result.summary.manifest;
    const id = localPackageId(
      manifest.id,
      manifest.version,
      result.summary.sourceChecksum,
    );
    const timestamp = new Date().toISOString();
    try {
      await store.packages.put({
        id,
        manifest,
        archive: new Blob([result.sourceArchive], { type: "application/zip" }),
        sourceFilename: file.name,
        sourceChecksum: result.summary.sourceChecksum,
        archiveSize: result.summary.sourceSize,
        importedAt: timestamp,
        validation: result.validation,
      });
      await store.library.put({
        packageId: id,
        title: manifest.title,
        packageKind: manifest.kind,
        mcfVersion: manifest.mcf,
        version: manifest.version,
        addedAt: timestamp,
        origin: "imported",
        source: { type: "package", packageRecordId: id },
      });
      const carried = await carryOverProgress(
        store,
        course,
        id,
        result.summary.sourceChecksum,
      );
      setMessage(
        `${manifest.title} was added to this browser.${carried ? ` Your progress from version ${carried} was carried over.` : ""}`,
      );
      await refresh();
    } catch (reason) {
      setMessage(undefined);
      setError(
        isQuotaError(reason)
          ? "Browser storage quota was exceeded. Remove another local package and try again."
          : "The package could not be saved. The source file is unchanged; retry or export other local work before clearing browser storage.",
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
              disabled={busy}
              onChange={(event) => void importArchive(event)}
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
        <div className="library-grid">
          {entries.map((entry) => {
            const state = progress[entry.packageId];
            const percentage = state
              ? Math.round(
                  (Object.values(state.lessons).filter(Boolean).length /
                    Math.max(1, Object.keys(state.lessons).length)) *
                    100,
                )
              : 0;
            const lesson = state?.currentLessonId;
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
                    {state?.completedAt ? "Complete" : `${percentage}%`}
                  </Status>
                  <SyncStatus category="library" stableId={entry.packageId} />
                </div>
                <p>
                  {entry.packageKind} · Format {entry.mcfVersion} · v
                  {entry.version}
                </p>
                <h2>{entry.title}</h2>
                <div
                  className="library-progress"
                  aria-label={`${percentage}% complete`}
                >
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
