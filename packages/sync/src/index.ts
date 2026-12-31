import type {
  LocalSyncConflict,
  LocalSyncCounts,
  LocalSyncOutboxOperation,
  LocalSyncRecord,
  LocalSyncStore,
  StoredValue,
  SyncCategory,
} from "@theoria/local-store";
import {
  mergeProgress,
  type CompilationRecord,
  type ImportedPackage,
  type LearnerProgress,
  type LibraryEntry,
  type PackageDraft,
} from "@theoria/package-model";
import type {
  RemoteSyncCounts,
  RemoteSyncRecord,
  SyncBlobKind,
  SyncBlobReference,
  SyncClient,
} from "@theoria/platform-client";

export const SYNC_ARTIFACT_LIMIT = 25 * 1024 * 1024;
export const SYNC_IDLE_INTERVAL = 60_000;
/** After this many failures an operation waits until someone asks for it again. */
const ATTEMPT_LIMIT = 5;

export const syncRetryDelay = (
  failureCount: number,
  baseDelay = 1_000,
  maximumDelay = SYNC_IDLE_INTERVAL,
): number =>
  Math.min(maximumDelay, baseDelay * 2 ** Math.max(0, failureCount - 1));

export type SyncOnboardingChoice =
  | "merge"
  | "upload"
  | "download"
  | "local-only";

export interface SyncPlan {
  readonly local: LocalSyncCounts;
  readonly remote: RemoteSyncCounts;
  readonly unclaimedDrafts: number;
}

export interface SyncProgress {
  readonly phase:
    | "planning"
    | "downloading"
    | "uploading"
    | "reconciling"
    | "complete"
    | "paused";
  readonly category?: SyncCategory;
  readonly completed: number;
  readonly total: number;
  readonly message: string;
}

export interface SyncRunResult {
  readonly uploaded: number;
  readonly downloaded: number;
  readonly conflicts: number;
  readonly failed: number;
  /** Drafts of another device that hold files over the size limit, so they can't be opened here. */
  readonly skipped: number;
  readonly cursor: number;
}

type BinaryMarker = {
  readonly $theoriaBlob: SyncBlobReference & {
    readonly representation: "blob" | "array-buffer";
  };
};

type EncodedValue = {
  readonly payload: Readonly<Record<string, unknown>>;
  readonly artifactStatus: LocalSyncRecord["artifactStatus"];
};

type SyncRunOptions = {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: SyncProgress) => void;
  readonly startCursor?: number;
  /** Try again what failed too often to be tried in the background. */
  readonly retryFailed?: boolean;
};

type Reconciled = {
  readonly downloaded: number;
  readonly conflicts: number;
  readonly skipped?: number;
  /** The local copy changed while the cloud copy was downloading: look at it again. */
  readonly again?: true;
};

const activeRuns = new WeakMap<SyncClient, Promise<SyncRunResult>>();

const abortIfNeeded = (signal?: AbortSignal): void => {
  if (signal?.aborted)
    throw new DOMException("Synchronization cancelled.", "AbortError");
};

const checksum = async (blob: Blob): Promise<string> => {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
  );
  return [...digest]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
};

const binaryKind = (category: SyncCategory, property: string): SyncBlobKind => {
  if (category === "draft" && property === "originalSourceArchive")
    return "draft";
  if (category === "local_package") return "local_package";
  if (category === "compilation" && property === "sourceArchive")
    return "source";
  if (category === "compilation" && property === "compiledArtifact")
    return "compiled";
  return "record_binary";
};

const sourceChecksum = (value: StoredValue | undefined): string | undefined => {
  if (!value) return undefined;
  if ("sourceChecksum" in value && typeof value.sourceChecksum === "string")
    return value.sourceChecksum;
  return undefined;
};

const updatedAt = (value: StoredValue): string => {
  if ("updatedAt" in value && typeof value.updatedAt === "string")
    return value.updatedAt;
  if ("addedAt" in value) return value.lastOpenedAt ?? value.addedAt;
  if ("importedAt" in value) return value.importedAt;
  return new Date().toISOString();
};

async function encodeValue(
  category: SyncCategory,
  value: StoredValue,
  remote: SyncClient,
  signal?: AbortSignal,
  onArtifactProgress?: (percentage: number) => void,
): Promise<EncodedValue> {
  let metadataOnly = false;

  const visit = async (input: unknown, property = ""): Promise<unknown> => {
    abortIfNeeded(signal);
    if (input instanceof Blob || input instanceof ArrayBuffer) {
      const blob =
        input instanceof Blob
          ? input
          : new Blob([input], { type: "application/octet-stream" });
      const reference = {
        checksum: await checksum(blob),
        kind: binaryKind(category, property),
        byteSize: blob.size,
        contentType: blob.type || "application/octet-stream",
      };
      if (blob.size > SYNC_ARTIFACT_LIMIT) {
        metadataOnly = true;
        return {
          $theoriaBlob: {
            ...reference,
            available: false,
            representation: input instanceof Blob ? "blob" : "array-buffer",
          },
        } satisfies BinaryMarker;
      }
      const uploaded = await remote.uploadBlob(reference, blob, {
        ...(signal ? { signal } : {}),
        ...(onArtifactProgress ? { onProgress: onArtifactProgress } : {}),
      });
      return {
        $theoriaBlob: {
          ...uploaded,
          representation: input instanceof Blob ? "blob" : "array-buffer",
        },
      } satisfies BinaryMarker;
    }
    if (Array.isArray(input))
      return Promise.all(input.map((item) => visit(item, property)));
    if (input && typeof input === "object") {
      const result: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(input))
        result[key] = await visit(nested, key);
      return result;
    }
    return input;
  };

  const payload = (await visit(value)) as Readonly<Record<string, unknown>>;
  return {
    payload,
    artifactStatus: metadataOnly ? "metadata_only" : "available",
  };
}

const hasUnavailableFile = (input: unknown): boolean =>
  input !== null &&
  typeof input === "object" &&
  ("$theoriaBlob" in input
    ? !(input as BinaryMarker).$theoriaBlob.available
    : Object.values(input).some(hasUnavailableFile));

/** What `decodeValue` puts in the place of a file it couldn't get. */
const hasEmptyFile = (value: StoredValue | undefined): boolean =>
  Object.values(value ?? {}).some(
    (item) => item instanceof Blob && item.size === 0,
  );

async function decodeValue(
  payload: Readonly<Record<string, unknown>>,
  remote: SyncClient,
  signal?: AbortSignal,
): Promise<StoredValue> {
  const visit = async (input: unknown): Promise<unknown> => {
    abortIfNeeded(signal);
    if (input && typeof input === "object" && "$theoriaBlob" in input) {
      const marker = (input as BinaryMarker).$theoriaBlob;
      if (!marker.available)
        return marker.representation === "blob"
          ? new Blob([], { type: marker.contentType })
          : new ArrayBuffer(0);
      const blob = await remote.downloadBlob(marker);
      return marker.representation === "blob" ? blob : await blob.arrayBuffer();
    }
    if (Array.isArray(input)) return Promise.all(input.map(visit));
    if (input && typeof input === "object") {
      const result: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(input))
        result[key] = await visit(nested);
      return result;
    }
    return input;
  };
  return (await visit(payload)) as StoredValue;
}

export class TheoriaSyncEngine {
  constructor(
    private readonly local: LocalSyncStore,
    private readonly remote: SyncClient,
  ) {}

  async plan(userId: string): Promise<SyncPlan> {
    const [local, remote, drafts] = await Promise.all([
      this.local.counts(),
      this.remote.counts(),
      this.local.values("draft"),
    ]);
    const unclaimedDrafts = drafts.filter(
      (value) => (value as PackageDraft).owner?.userId !== userId,
    ).length;
    return { local, remote, unclaimedDrafts };
  }

  async enable(
    choice: SyncOnboardingChoice,
    userId: string,
    deviceName = "This browser",
    options: {
      readonly signal?: AbortSignal;
      readonly onProgress?: (progress: SyncProgress) => void;
    } = {},
  ): Promise<SyncRunResult | undefined> {
    let settings = await this.local.settings();
    if (settings.userId && settings.userId !== userId) {
      // Revisions, queued work and conflicts of one account mean nothing in another one.
      await this.local.resetAccount();
      settings = await this.local.settings();
    }
    if (choice === "local-only") {
      await this.local.configure({
        enabled: false,
        userId,
        pausedReason: "user",
      });
      return undefined;
    }
    await this.remote.registerDevice(settings.deviceId, deviceName, true);
    await this.local.configure({
      enabled: true,
      userId,
      deviceName,
      pausedReason: undefined,
      lastCursor: 0,
    });
    if (choice !== "download") await this.enqueueOwnedLocal(userId);
    return this.syncNow(userId, {
      ...options,
      startCursor: 0,
      retryFailed: true,
    });
  }

  async disable(): Promise<void> {
    const settings = await this.local.settings();
    if (settings.userId)
      await this.remote.registerDevice(
        settings.deviceId,
        settings.deviceName,
        false,
      );
    await this.local.configure({
      enabled: false,
      pausedReason: "user",
    });
  }

  async enqueueOwnedLocal(userId: string): Promise<void> {
    const categories: readonly SyncCategory[] = [
      "draft",
      "local_package",
      "library",
      "progress",
      "compilation",
    ];
    for (const category of categories) {
      const values = await this.values(category);
      for (const value of values) {
        if (
          category === "draft" &&
          (value as PackageDraft).owner?.userId !== userId
        )
          continue;
        await this.local.markDirty(category, this.stableId(category, value));
      }
    }
  }

  /** `userId` is the signed-in account. Nothing moves when this device belongs to another one. */
  async syncNow(
    userId: string,
    options: SyncRunOptions = {},
  ): Promise<SyncRunResult> {
    const existing = activeRuns.get(this.remote);
    if (existing) return existing;
    const running = this.performSync(userId, options);
    activeRuns.set(this.remote, running);
    try {
      return await running;
    } finally {
      if (activeRuns.get(this.remote) === running) {
        activeRuns.delete(this.remote);
      }
    }
  }

  private async performSync(
    userId: string,
    options: SyncRunOptions,
  ): Promise<SyncRunResult> {
    const settings = await this.local.settings();
    if (!settings.enabled || !settings.userId)
      throw new Error("Synchronization is not enabled on this device.");
    if (settings.userId !== userId)
      throw new Error("This device synchronizes with another account.");
    if (
      typeof window !== "undefined" &&
      typeof navigator !== "undefined" &&
      !navigator.onLine
    ) {
      await this.local.configure({ pausedReason: "offline" });
      throw new Error("Synchronization is waiting for a network connection.");
    }
    abortIfNeeded(options.signal);
    options.onProgress?.({
      phase: "downloading",
      completed: 0,
      total: 1,
      message: "Checking cloud changes",
    });
    let cursor = options.startCursor ?? settings.lastCursor;
    let downloaded = 0;
    let conflicts = 0;
    let skipped = 0;
    let failed = 0;
    // The next run starts at the first record that couldn't be fetched.
    let resumeAt: number | undefined;
    let hasMore = true;
    while (hasMore) {
      const page = await this.remote.list(cursor, 100);
      for (const record of page.records) {
        abortIfNeeded(options.signal);
        try {
          let result: Reconciled;
          let tries = 0;
          do result = await this.reconcile(record, options.signal);
          while (result.again && ++tries < 5);
          if (result.again) throw new Error("The record is being edited.");
          downloaded += result.downloaded;
          conflicts += result.conflicts;
          skipped += result.skipped ?? 0;
        } catch (reason) {
          if (reason instanceof DOMException && reason.name === "AbortError")
            throw reason;
          failed += 1;
          resumeAt ??= record.cursor - 1;
        }
      }
      cursor = page.nextCursor;
      hasMore = page.hasMore;
    }
    cursor = resumeAt ?? cursor;

    const outbox = await this.local.outbox();
    const operations = outbox.filter(
      (operation) => options.retryFailed || operation.attempts < ATTEMPT_LIMIT,
    );
    failed += outbox.length - operations.length;
    let uploaded = 0;
    for (const [index, operation] of operations.entries()) {
      abortIfNeeded(options.signal);
      options.onProgress?.({
        phase: "uploading",
        category: operation.category,
        completed: index,
        total: operations.length,
        message: `Synchronizing ${operation.category.replace("_", " ")}`,
      });
      try {
        await this.push(operation, settings.deviceId, options);
        uploaded += 1;
      } catch (reason) {
        if (reason instanceof DOMException && reason.name === "AbortError")
          throw reason;
        failed += 1;
        await this.local.fail(
          operation,
          reason instanceof Error ? reason.message : "Synchronization failed.",
        );
      }
    }
    const completedAt = new Date().toISOString();
    await this.local.configure({
      lastCursor: cursor,
      ...(failed ? {} : { lastSuccessfulSync: completedAt }),
      pausedReason: undefined,
    });
    options.onProgress?.({
      phase: "complete",
      completed: uploaded + downloaded,
      total: uploaded + downloaded,
      message: failed
        ? "Synchronization completed with retryable failures"
        : "Synchronization complete",
    });
    return { uploaded, downloaded, conflicts, failed, skipped, cursor };
  }

  private async push(
    operation: LocalSyncOutboxOperation,
    deviceId: string,
    options: {
      readonly signal?: AbortSignal;
      readonly onProgress?: (progress: SyncProgress) => void;
    },
  ): Promise<void> {
    const state = await this.local.record(
      operation.category,
      operation.stableId,
    );
    const value = await this.local.value(
      operation.category,
      operation.stableId,
    );
    if (!state) {
      await this.local.complete(operation.id);
      return;
    }
    if (
      operation.operation === "put" &&
      state.artifactStatus !== "available" &&
      hasEmptyFile(value)
    ) {
      // This device only has the description. The device with the file keeps the cloud record.
      await this.local.markSynced(
        operation.category,
        operation.stableId,
        state.remoteRevision,
        operation.localRevision,
        state.artifactStatus,
      );
      return;
    }
    const encoded =
      operation.operation === "delete" || !value
        ? { payload: {}, artifactStatus: state.artifactStatus }
        : await encodeValue(
            operation.category,
            value,
            this.remote,
            options.signal,
            (percentage) =>
              options.onProgress?.({
                phase: "uploading",
                category: operation.category,
                completed: percentage,
                total: 100,
                message: "Uploading private artifact",
              }),
          );
    const valueChecksum = sourceChecksum(value);
    const result = await this.remote.apply(
      {
        category: operation.category,
        stableId: operation.stableId,
        schemaVersion: 1,
        resetGeneration: state.resetGeneration,
        ...(valueChecksum ? { sourceChecksum: valueChecksum } : {}),
        payload: encoded.payload,
        artifactStatus: encoded.artifactStatus,
        deleted: operation.operation === "delete" || state.deleted,
        deviceId,
        operationId: `${deviceId}:${operation.category}:${operation.stableId}:${operation.localRevision}`,
      },
      state.remoteRevision,
    );
    await this.local.markSynced(
      operation.category,
      operation.stableId,
      result.revision,
      operation.localRevision,
      encoded.artifactStatus,
    );
  }

  private async reconcile(
    remoteRecord: RemoteSyncRecord,
    signal?: AbortSignal,
  ): Promise<Reconciled> {
    const state = await this.local.record(
      remoteRecord.category,
      remoteRecord.stableId,
    );
    const localValue = await this.local.value(
      remoteRecord.category,
      remoteRecord.stableId,
    );
    if (state?.remoteRevision === remoteRecord.revision)
      return { downloaded: 0, conflicts: 0 };
    // Only applied while the local copy is still the one that was looked at here.
    const unchanged = { expectedLocalRevision: state?.localRevision ?? 0 };
    const advance = async (): Promise<Reconciled> => {
      await this.local.setRemoteRevision(
        remoteRecord.category,
        remoteRecord.stableId,
        remoteRecord.revision,
      );
      return { downloaded: 0, conflicts: 0 };
    };
    // A deletion or restart that is on its way to the cloud stands. New work on a deleted draft wins.
    if (
      !localValue &&
      state?.dirty &&
      remoteRecord.category !== "draft" &&
      (await this.local.outbox()).some((item) => item.id === state.id)
    )
      return advance();
    if (!localValue || !state?.dirty) {
      if (
        !remoteRecord.deleted &&
        remoteRecord.artifactStatus !== "available" &&
        hasUnavailableFile(remoteRecord.payload)
      ) {
        // Without the files there is nothing to edit, and saving it would send empty files back.
        if (remoteRecord.category === "draft")
          return { downloaded: 0, conflicts: 0, skipped: 1 };
        // The complete copy is here: don't replace it by one without its file.
        if (
          localValue &&
          state &&
          remoteRecord.sourceChecksum === sourceChecksum(localValue)
        ) {
          await this.local.markSynced(
            remoteRecord.category,
            remoteRecord.stableId,
            remoteRecord.revision,
            state.localRevision,
            state.artifactStatus,
          );
          return { downloaded: 0, conflicts: 0 };
        }
      }
      const decoded = remoteRecord.deleted
        ? undefined
        : await decodeValue(remoteRecord.payload, this.remote, signal);
      const applied = await this.local.applyRemote(
        remoteRecord.category,
        remoteRecord.stableId,
        decoded,
        {
          remoteRevision: remoteRecord.revision,
          resetGeneration: remoteRecord.resetGeneration,
          deleted: remoteRecord.deleted,
          artifactStatus: remoteRecord.artifactStatus,
          updatedAt: remoteRecord.updatedAt,
          deviceId: remoteRecord.deviceId,
        },
        unchanged,
      );
      return applied
        ? { downloaded: 1, conflicts: 0 }
        : { downloaded: 0, conflicts: 0, again: true };
    }
    // A pull can observe an older revision written by this device while a
    // newer local edit is already queued. Advance the base revision without
    // clearing that edit so the pending push cannot become a false conflict.
    if (remoteRecord.deviceId === state.deviceId) return advance();
    if (remoteRecord.deleted) {
      if (
        !(
          remoteRecord.category === "progress" &&
          remoteRecord.resetGeneration >= state.resetGeneration
        ) &&
        !(
          remoteRecord.category === "library" &&
          remoteRecord.updatedAt >= state.updatedAt
        )
      )
        return advance();
      const applied = await this.local.applyRemote(
        remoteRecord.category,
        remoteRecord.stableId,
        undefined,
        {
          remoteRevision: remoteRecord.revision,
          resetGeneration: remoteRecord.resetGeneration,
          deleted: true,
          artifactStatus: remoteRecord.artifactStatus,
          updatedAt: remoteRecord.updatedAt,
          deviceId: remoteRecord.deviceId,
        },
        unchanged,
      );
      return applied
        ? { downloaded: 1, conflicts: 0 }
        : { downloaded: 0, conflicts: 0, again: true };
    }
    if (
      remoteRecord.category === "draft" &&
      hasUnavailableFile(remoteRecord.payload)
    ) {
      await advance();
      return { downloaded: 0, conflicts: 0, skipped: 1 };
    }

    const remoteValue = await decodeValue(
      remoteRecord.payload,
      this.remote,
      signal,
    );
    if (remoteRecord.category === "progress") {
      // The sync records know which copy was restarted; the values themselves may not.
      const merged = mergeProgress(
        {
          ...(localValue as LearnerProgress),
          resetGeneration: state.resetGeneration,
        },
        {
          ...(remoteValue as LearnerProgress),
          resetGeneration: remoteRecord.resetGeneration,
        },
      );
      const applied = await this.local.applyRemote(
        "progress",
        remoteRecord.stableId,
        merged,
        {
          remoteRevision: remoteRecord.revision,
          resetGeneration: Math.max(
            state.resetGeneration,
            remoteRecord.resetGeneration,
          ),
          deleted: false,
          artifactStatus: remoteRecord.artifactStatus,
          updatedAt: merged.updatedAt,
          deviceId: state.deviceId,
        },
        { ...unchanged, queue: true },
      );
      return applied
        ? { downloaded: 1, conflicts: 0 }
        : { downloaded: 0, conflicts: 0, again: true };
    }
    if (remoteRecord.category === "library") {
      const localEntry = localValue as LibraryEntry;
      const remoteEntry = remoteValue as LibraryEntry;
      const lastOpenedAt =
        (localEntry.lastOpenedAt ?? "") >= (remoteEntry.lastOpenedAt ?? "")
          ? localEntry.lastOpenedAt
          : remoteEntry.lastOpenedAt;
      const merged = {
        ...(localEntry.addedAt <= remoteEntry.addedAt
          ? localEntry
          : remoteEntry),
        ...(lastOpenedAt ? { lastOpenedAt } : {}),
      } satisfies LibraryEntry;
      const applied = await this.local.applyRemote(
        "library",
        remoteRecord.stableId,
        merged,
        {
          remoteRevision: remoteRecord.revision,
          resetGeneration: 0,
          deleted: false,
          artifactStatus: remoteRecord.artifactStatus,
          updatedAt: new Date().toISOString(),
          deviceId: state.deviceId,
        },
        { ...unchanged, queue: true },
      );
      return applied
        ? { downloaded: 1, conflicts: 0 }
        : { downloaded: 0, conflicts: 0, again: true };
    }
    if (
      (remoteRecord.category === "compilation" ||
        remoteRecord.category === "local_package") &&
      remoteRecord.sourceChecksum &&
      remoteRecord.sourceChecksum === sourceChecksum(localValue)
    ) {
      await this.local.markSynced(
        remoteRecord.category,
        remoteRecord.stableId,
        remoteRecord.revision,
        state.localRevision,
        state.artifactStatus,
      );
      return { downloaded: 0, conflicts: 0 };
    }
    await this.preserveConflict(localValue, remoteValue, state, remoteRecord);
    return { downloaded: 1, conflicts: 1 };
  }

  private async preserveConflict(
    localValue: StoredValue,
    remoteValue: StoredValue,
    localState: LocalSyncRecord,
    remoteRecord: RemoteSyncRecord,
  ): Promise<void> {
    const suffix = (
      remoteRecord.sourceChecksum ?? String(remoteRecord.revision)
    ).slice(0, 8);
    const conflictCopyId = `${remoteRecord.stableId}-conflict-${suffix}`;
    let copy = remoteValue;
    if (remoteRecord.category === "draft")
      copy = {
        ...(remoteValue as PackageDraft),
        id: conflictCopyId,
        title: `${(remoteValue as PackageDraft).title} (conflict copy)`,
      } as PackageDraft;
    else if (remoteRecord.category === "compilation")
      copy = {
        ...(remoteValue as CompilationRecord),
        id: conflictCopyId,
      };
    else if (remoteRecord.category === "local_package")
      copy = {
        ...(remoteValue as ImportedPackage),
        id: conflictCopyId,
      } as ImportedPackage;
    await this.local.applyRemote(remoteRecord.category, conflictCopyId, copy, {
      remoteRevision: 0,
      resetGeneration: remoteRecord.resetGeneration,
      deleted: false,
      artifactStatus: remoteRecord.artifactStatus,
      updatedAt: remoteRecord.updatedAt,
      deviceId: remoteRecord.deviceId,
    });
    await this.local.setRemoteRevision(
      remoteRecord.category,
      remoteRecord.stableId,
      remoteRecord.revision,
    );
    const localChecksum = sourceChecksum(localValue);
    const conflict: LocalSyncConflict = {
      id: `${remoteRecord.category}:${remoteRecord.stableId}:${remoteRecord.revision}`,
      category: remoteRecord.category,
      stableId: remoteRecord.stableId,
      conflictCopyId,
      localRevision: localState.localRevision,
      remoteRevision: remoteRecord.revision,
      ...(localChecksum ? { localChecksum } : {}),
      ...(remoteRecord.sourceChecksum
        ? { remoteChecksum: remoteRecord.sourceChecksum }
        : {}),
      localUpdatedAt: updatedAt(localValue),
      remoteUpdatedAt: remoteRecord.updatedAt,
      localDeviceId: localState.deviceId,
      remoteDeviceId: remoteRecord.deviceId,
      summary:
        "Both devices changed this immutable source independently. The cloud version was restored as a conflict copy.",
      createdAt: new Date().toISOString(),
    };
    await this.local.putConflict(conflict);
  }

  private async values(
    category: SyncCategory,
  ): Promise<readonly StoredValue[]> {
    return this.local.values(category);
  }

  private stableId(category: SyncCategory, value: StoredValue): string {
    if (category === "draft") return (value as PackageDraft).id;
    if (category === "progress") return (value as LearnerProgress).packageId;
    if (category === "library") return (value as LibraryEntry).packageId;
    if (category === "local_package") return (value as ImportedPackage).id;
    return (value as CompilationRecord).id;
  }
}

export * from "./backup";
export { mergeProgress };

export const syncStatusLabel = (
  record: LocalSyncRecord | undefined,
  enabled: boolean,
): "Local only" | "Waiting to sync" | "Synced" | "Conflict" | "Sync failed" => {
  if (!enabled || !record) return "Local only";
  if (record.lastError) return "Sync failed";
  if (record.dirty) return "Waiting to sync";
  return "Synced";
};
