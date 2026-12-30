import type {
  ProviderCredential,
  ProviderCredentialStore,
  ProviderId,
} from "@theoria/ai-provider";
import type {
  CompilationRecord,
  DraftId,
  ImportedPackage,
  LearnerProgress,
  LibraryEntry,
  PackageDraft,
  PackageId,
} from "@theoria/package-model";

export interface DraftStore {
  list(): Promise<readonly PackageDraft[]>;
  get(id: DraftId): Promise<PackageDraft | undefined>;
  put(draft: PackageDraft): Promise<void>;
  /**
   * Stores a draft that was opened as `known`. Stores nothing and answers false when another tab or
   * a sync stored a different one since, or deleted it.
   */
  putIfUnchanged(draft: PackageDraft, known: PackageDraft): Promise<boolean>;
  delete(id: DraftId): Promise<void>;
}

export interface ImportedPackageStore {
  list(): Promise<readonly ImportedPackage[]>;
  get(id: PackageId): Promise<ImportedPackage | undefined>;
  put(value: ImportedPackage): Promise<void>;
  delete(id: PackageId): Promise<void>;
}

export interface LibraryStore {
  list(): Promise<readonly LibraryEntry[]>;
  get(id: PackageId): Promise<LibraryEntry | undefined>;
  put(value: LibraryEntry): Promise<void>;
  delete(id: PackageId): Promise<void>;
}

export interface ProgressStore {
  list(): Promise<readonly LearnerProgress[]>;
  get(id: PackageId): Promise<LearnerProgress | undefined>;
  put(value: LearnerProgress): Promise<void>;
  /**
   * Stores what `combine` makes of the record that is stored at that moment. Another tab or a sync
   * can't write in between, so neither side can overwrite answers it hasn't seen.
   */
  update(
    id: PackageId,
    combine: (stored: LearnerProgress | undefined) => LearnerProgress,
  ): Promise<LearnerProgress>;
  delete(id: PackageId): Promise<void>;
}

export interface CompilationStore {
  list(): Promise<readonly CompilationRecord[]>;
  get(id: string): Promise<CompilationRecord | undefined>;
  put(value: CompilationRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface LocalStore {
  readonly drafts: DraftStore;
  readonly packages: ImportedPackageStore;
  readonly library: LibraryStore;
  readonly progress: ProgressStore;
  readonly compilations: CompilationStore;
  /** Device-local provider secrets. This store is intentionally outside account sync. */
  readonly credentials: ProviderCredentialStore;
  readonly sync: LocalSyncStore;
}

export interface ResolvedLibrarySource {
  readonly archive: Blob;
  readonly compiledArtifact?: Blob;
}

type StoreName =
  | "drafts"
  | "packages"
  | "library"
  | "progress"
  | "compilations";

export type SyncCategory =
  | "draft"
  | "progress"
  | "library"
  | "local_package"
  | "compilation";

export interface LocalSyncSettings {
  readonly key: "device";
  readonly deviceId: string;
  readonly deviceName: string;
  readonly enabled: boolean;
  readonly userId?: string;
  readonly lastSuccessfulSync?: string | undefined;
  readonly lastCursor: number;
  readonly pausedReason?: "offline" | "expired" | "user" | undefined;
}

export interface LocalSyncRecord {
  readonly id: string;
  readonly category: SyncCategory;
  readonly stableId: string;
  readonly localRevision: number;
  readonly remoteRevision: number;
  readonly resetGeneration: number;
  readonly dirty: boolean;
  readonly deleted: boolean;
  readonly artifactStatus: "available" | "metadata_only" | "unavailable";
  readonly updatedAt: string;
  readonly deviceId: string;
  readonly lastError?: string;
}

export interface LocalSyncOutboxOperation {
  readonly id: string;
  readonly category: SyncCategory;
  readonly stableId: string;
  readonly operation: "put" | "delete";
  readonly localRevision: number;
  readonly createdAt: string;
  readonly attempts: number;
  readonly status: "pending" | "failed";
  readonly lastError?: string;
}

export interface LocalSyncConflict {
  readonly id: string;
  readonly category: SyncCategory;
  readonly stableId: string;
  readonly conflictCopyId?: string;
  readonly localRevision: number;
  readonly remoteRevision: number;
  readonly localChecksum?: string;
  readonly remoteChecksum?: string;
  readonly localUpdatedAt: string;
  readonly remoteUpdatedAt: string;
  readonly localDeviceId: string;
  readonly remoteDeviceId: string;
  readonly summary: string;
  readonly createdAt: string;
}

export interface LocalSyncCounts {
  readonly drafts: number;
  readonly library: number;
  readonly progress: number;
  readonly compilations: number;
  readonly localPackages: number;
}

export interface ApplyRemoteOptions {
  /** Only apply while the local record still has this revision (0: there is no local record). */
  readonly expectedLocalRevision?: number;
  /** The value holds local edits too, so send it back. */
  readonly queue?: boolean;
}

export interface LocalSyncStore {
  settings(): Promise<LocalSyncSettings>;
  configure(
    update: Partial<Omit<LocalSyncSettings, "key" | "deviceId">>,
  ): Promise<LocalSyncSettings>;
  counts(): Promise<LocalSyncCounts>;
  value(
    category: SyncCategory,
    stableId: string,
  ): Promise<StoredValue | undefined>;
  values(category: SyncCategory): Promise<readonly StoredValue[]>;
  records(): Promise<readonly LocalSyncRecord[]>;
  record(
    category: SyncCategory,
    stableId: string,
  ): Promise<LocalSyncRecord | undefined>;
  markDirty(category: SyncCategory, stableId: string): Promise<void>;
  /** `localRevision` is the revision that was sent. A newer edit stays queued. */
  markSynced(
    category: SyncCategory,
    stableId: string,
    remoteRevision: number,
    localRevision: number,
    artifactStatus?: LocalSyncRecord["artifactStatus"],
  ): Promise<void>;
  setRemoteRevision(
    category: SyncCategory,
    stableId: string,
    remoteRevision: number,
  ): Promise<void>;
  applyRemote(
    category: SyncCategory,
    stableId: string,
    value: StoredValue | undefined,
    state: Pick<
      LocalSyncRecord,
      | "remoteRevision"
      | "resetGeneration"
      | "deleted"
      | "artifactStatus"
      | "updatedAt"
      | "deviceId"
    >,
    options?: ApplyRemoteOptions,
  ): Promise<boolean>;
  /** Forgets everything about the account this device synchronized with. Local data stays. */
  resetAccount(): Promise<void>;
  outbox(): Promise<readonly LocalSyncOutboxOperation[]>;
  fail(operation: LocalSyncOutboxOperation, message: string): Promise<void>;
  complete(operationId: string): Promise<void>;
  conflicts(): Promise<readonly LocalSyncConflict[]>;
  putConflict(conflict: LocalSyncConflict): Promise<void>;
  deleteConflict(id: string): Promise<void>;
}
export type StoredValue =
  | PackageDraft
  | ImportedPackage
  | LibraryEntry
  | LearnerProgress
  | CompilationRecord;

const storeFor = (category: SyncCategory): StoreName =>
  category === "draft"
    ? "drafts"
    : category === "progress"
      ? "progress"
      : category === "library"
        ? "library"
        : category === "local_package"
          ? "packages"
          : "compilations";

const queued = (state: LocalSyncRecord): LocalSyncOutboxOperation => ({
  id: state.id,
  category: state.category,
  stableId: state.stableId,
  operation: state.deleted ? "delete" : "put",
  localRevision: state.localRevision,
  createdAt: new Date().toISOString(),
  attempts: 0,
  status: "pending",
});

const requestResult = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed."));
  });

const transactionDone = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed."));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
  });

type SyncStoreName =
  | "syncSettings"
  | "syncRecords"
  | "syncOutbox"
  | "syncConflicts";

type Mutation =
  | {
      readonly type: "put";
      readonly combine: (stored: StoredValue | undefined) => StoredValue;
    }
  | { readonly type: "delete" }
  /** Queues the stored value without changing it. */
  | { readonly type: "touch" };

class StoredElsewhere extends Error {}

const newSettings = (): LocalSyncSettings => ({
  key: "device",
  deviceId: globalThis.crypto.randomUUID(),
  deviceName: "This browser",
  enabled: false,
  lastCursor: 0,
});

export class IndexedDbLocalStore implements LocalStore {
  readonly drafts: DraftStore = {
    ...this.repository<PackageDraft, DraftId>("drafts"),
    putIfUnchanged: async (draft, known) => {
      try {
        await this.mutate("draft", draft.id, {
          type: "put",
          combine: (stored) => {
            const current = stored as PackageDraft | undefined;
            if (
              current?.updatedAt !== known.updatedAt ||
              current.revision !== known.revision
            )
              throw new StoredElsewhere();
            return draft;
          },
        });
        return true;
      } catch (reason) {
        if (reason instanceof StoredElsewhere) return false;
        throw reason;
      }
    },
  };
  readonly packages = this.repository<ImportedPackage, PackageId>("packages");
  readonly library = this.repository<LibraryEntry, PackageId>("library");
  readonly progress = this.repository<LearnerProgress, PackageId>("progress");
  readonly compilations = this.repository<CompilationRecord, string>(
    "compilations",
    "compilation",
  );
  readonly credentials: ProviderCredentialStore = {
    get: (provider) => this.getCredential(provider),
    put: (credential) => this.putCredential(credential),
    remove: (provider) => this.removeCredential(provider),
    selectedModel: async (provider) =>
      (await this.getCredential(provider))?.selectedModelId,
    selectModel: (provider, modelId) =>
      this.selectCredentialModel(provider, modelId),
  };
  readonly sync: LocalSyncStore = {
    settings: () => this.syncSettings(),
    configure: (update) => this.configureSync(update),
    counts: () => this.syncCounts(),
    value: (category, stableId) =>
      this.read(storeFor(category), (store) => store.get(stableId)),
    values: (category) =>
      this.read(storeFor(category), (store) => store.getAll()),
    records: () => this.read("syncRecords", (store) => store.getAll()),
    record: (category, stableId) =>
      this.read("syncRecords", (store) => store.get(`${category}:${stableId}`)),
    markDirty: async (category, stableId) => {
      await this.mutate(category, stableId, { type: "touch" });
    },
    markSynced: (category, stableId, remoteRevision, localRevision, status) =>
      this.markSynced(
        category,
        stableId,
        remoteRevision,
        localRevision,
        status,
      ),
    setRemoteRevision: (category, stableId, remoteRevision) =>
      this.setRemoteRevision(category, stableId, remoteRevision),
    applyRemote: (category, stableId, value, state, options) =>
      this.applyRemote(category, stableId, value, state, options),
    resetAccount: () => this.resetAccount(),
    outbox: () => this.read("syncOutbox", (store) => store.getAll()),
    fail: (operation, message) => this.failOutbox(operation, message),
    complete: (operationId) =>
      this.write("syncOutbox", (store) => store.delete(operationId)),
    conflicts: () => this.read("syncConflicts", (store) => store.getAll()),
    putConflict: (conflict) =>
      this.write("syncConflicts", (store) => store.put(conflict)),
    deleteConflict: (id) =>
      this.write("syncConflicts", (store) => store.delete(id)),
  };

  private connection: Promise<IDBDatabase> | undefined;

  constructor(
    private readonly databaseName = "theoria",
    private readonly indexedDb: IDBFactory = globalThis.indexedDB,
  ) {}

  private open(): Promise<IDBDatabase> {
    if (this.connection) return this.connection;
    const forget = () => {
      this.connection = undefined;
    };
    const request = this.indexedDb.open(this.databaseName, 6);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("drafts")) {
        database.createObjectStore("drafts", { keyPath: "id" });
        database.createObjectStore("packages", { keyPath: "id" });
        database.createObjectStore("library", { keyPath: "packageId" });
        database.createObjectStore("progress", { keyPath: "packageId" });
      }
      if (!database.objectStoreNames.contains("compilations")) {
        const compilations = database.createObjectStore("compilations", {
          keyPath: "id",
        });
        compilations.createIndex("createdAt", "createdAt");
        compilations.createIndex("sourceChecksum", "sourceChecksum");
      }
      // Database upgrades through v6 are additive. Draft schema migration is
      // performed record-by-record by the authoring domain so source blobs are
      // never rewritten merely by opening the database.
      if (!database.objectStoreNames.contains("library")) {
        database.createObjectStore("library", { keyPath: "packageId" });
      }
      if (!database.objectStoreNames.contains("syncSettings")) {
        database.createObjectStore("syncSettings", { keyPath: "key" });
      }
      if (!database.objectStoreNames.contains("syncRecords")) {
        const records = database.createObjectStore("syncRecords", {
          keyPath: "id",
        });
        records.createIndex("category", "category");
        records.createIndex("dirty", "dirty");
      }
      if (!database.objectStoreNames.contains("syncOutbox")) {
        const outbox = database.createObjectStore("syncOutbox", {
          keyPath: "id",
        });
        outbox.createIndex("status", "status");
        outbox.createIndex("createdAt", "createdAt");
      }
      if (!database.objectStoreNames.contains("syncConflicts")) {
        const conflicts = database.createObjectStore("syncConflicts", {
          keyPath: "id",
        });
        conflicts.createIndex("category", "category");
        conflicts.createIndex("createdAt", "createdAt");
      }
      if (!database.objectStoreNames.contains("providerCredentials")) {
        database.createObjectStore("providerCredentials", {
          keyPath: "providerId",
        });
      }
    };
    this.connection = requestResult(request).then((database) => {
      // A newer version of the site in another tab can only upgrade once this one lets go.
      database.onversionchange = () => {
        forget();
        database.close();
      };
      database.onclose = forget;
      return database;
    });
    this.connection.catch(forget);
    return this.connection;
  }

  private async transaction(
    stores: string | string[],
    mode: IDBTransactionMode,
  ): Promise<IDBTransaction> {
    const database = await this.open();
    try {
      return database.transaction(stores, mode);
    } catch (reason) {
      if (
        !(reason instanceof DOMException && reason.name === "InvalidStateError")
      )
        throw reason;
      // The connection was closed between opening and using it.
      this.connection = undefined;
      return (await this.open()).transaction(stores, mode);
    }
  }

  private async read<T>(
    storeName: StoreName | SyncStoreName | "providerCredentials",
    request: (store: IDBObjectStore) => IDBRequest,
  ): Promise<T> {
    const transaction = await this.transaction(storeName, "readonly");
    return requestResult(
      request(transaction.objectStore(storeName)),
    ) as Promise<T>;
  }

  private async write(
    storeName: SyncStoreName,
    change: (store: IDBObjectStore) => void,
  ): Promise<void> {
    const transaction = await this.transaction(storeName, "readwrite");
    const done = transactionDone(transaction);
    change(transaction.objectStore(storeName));
    await done;
  }

  private getCredential(
    provider: ProviderId,
  ): Promise<ProviderCredential | undefined> {
    return this.read("providerCredentials", (store) => store.get(provider));
  }

  private async putCredential(credential: ProviderCredential): Promise<void> {
    const transaction = await this.transaction(
      "providerCredentials",
      "readwrite",
    );
    transaction.objectStore("providerCredentials").put(credential);
    await transactionDone(transaction);
  }

  private async removeCredential(provider: ProviderId): Promise<void> {
    const transaction = await this.transaction(
      "providerCredentials",
      "readwrite",
    );
    transaction.objectStore("providerCredentials").delete(provider);
    await transactionDone(transaction);
  }

  private async selectCredentialModel(
    provider: ProviderId,
    modelId: string,
  ): Promise<void> {
    const credential = await this.getCredential(provider);
    if (!credential)
      throw new Error("Connect the provider before selecting a model.");
    await this.putCredential({
      ...credential,
      selectedModelId: modelId,
      updatedAt: new Date().toISOString(),
    });
  }

  private repository<T extends StoredValue, K extends IDBValidKey>(
    storeName: StoreName,
    category: SyncCategory = storeName === "drafts"
      ? "draft"
      : storeName === "packages"
        ? "local_package"
        : storeName === "library"
          ? "library"
          : storeName === "progress"
            ? "progress"
            : "compilation",
  ): {
    list(): Promise<readonly T[]>;
    get(id: K): Promise<T | undefined>;
    put(value: T): Promise<void>;
    update(id: K, combine: (stored: T | undefined) => T): Promise<T>;
    delete(id: K): Promise<void>;
  } {
    const update = async (id: K, combine: (stored: T | undefined) => T) =>
      (await this.mutate(category, String(id), {
        type: "put",
        combine: combine as (stored: StoredValue | undefined) => StoredValue,
      })) as T;
    return {
      list: () => this.read<T[]>(storeName, (store) => store.getAll()),
      get: (id) =>
        this.read<T | undefined>(storeName, (store) => store.get(id)),
      update,
      put: async (value) => {
        await update(this.keyFor(category, value) as unknown as K, () => value);
      },
      delete: async (id) => {
        await this.mutate(category, String(id), { type: "delete" });
      },
    };
  }

  private keyFor(category: SyncCategory, value: StoredValue): string {
    if (category === "draft") return (value as PackageDraft).id;
    if (category === "local_package") return (value as ImportedPackage).id;
    if (category === "library") return (value as LibraryEntry).packageId;
    if (category === "progress") return (value as LearnerProgress).packageId;
    return (value as CompilationRecord).id;
  }

  private syncSettings(): Promise<LocalSyncSettings> {
    return this.changeSettings((current) => current);
  }

  private async changeSettings(
    change: (current: LocalSyncSettings) => LocalSyncSettings,
  ): Promise<LocalSyncSettings> {
    const existing = await this.read<LocalSyncSettings | undefined>(
      "syncSettings",
      (store) => store.get("device"),
    );
    if (existing && change(existing) === existing) return existing;
    const transaction = await this.transaction("syncSettings", "readwrite");
    const done = transactionDone(transaction);
    const store = transaction.objectStore("syncSettings");
    const current = ((await requestResult(store.get("device"))) ??
      newSettings()) as LocalSyncSettings;
    const next = change(current);
    store.put(next);
    await done;
    return next;
  }

  private async configureSync(
    update: Partial<Omit<LocalSyncSettings, "key" | "deviceId">>,
  ): Promise<LocalSyncSettings> {
    const next = await this.changeSettings((current) => ({
      ...current,
      ...update,
    }));
    this.notifySync("configuration");
    return next;
  }

  private async syncCounts(): Promise<LocalSyncCounts> {
    const count = (name: StoreName) =>
      this.read<number>(name, (store) => store.count());
    const [drafts, library, progress, compilations, localPackages] =
      await Promise.all([
        count("drafts"),
        count("library"),
        count("progress"),
        count("compilations"),
        count("packages"),
      ]);
    return { drafts, library, progress, compilations, localPackages };
  }

  /** Changes a value, its sync record and the outbox in one transaction. */
  private async mutate(
    category: SyncCategory,
    stableId: string,
    mutation: Mutation,
  ): Promise<StoredValue | undefined> {
    const id = `${category}:${stableId}`;
    const storeName = storeFor(category);
    const transaction = await this.transaction(
      [storeName, "syncRecords", "syncOutbox", "syncSettings"],
      "readwrite",
    );
    const done = transactionDone(transaction);
    // Reported through `done`; without this a failure below would go unhandled.
    done.catch(() => undefined);
    const values = transaction.objectStore(storeName);
    const records = transaction.objectStore("syncRecords");
    const device = transaction.objectStore("syncSettings");
    const [stored, previous, configured] = (await Promise.all([
      requestResult(values.get(stableId)),
      requestResult(records.get(id)),
      requestResult(device.get("device")),
    ])) as [
      StoredValue | undefined,
      LocalSyncRecord | undefined,
      LocalSyncSettings | undefined,
    ];
    const settings = configured ?? newSettings();
    if (!configured) device.put(settings);
    const deleted = mutation.type === "delete";
    let value: StoredValue | undefined;
    try {
      value =
        mutation.type === "put"
          ? mutation.combine(stored)
          : deleted
            ? undefined
            : stored;
      if (deleted) values.delete(stableId);
      else if (mutation.type === "put") values.put(value);
    } catch (reason) {
      transaction.abort();
      throw reason;
    }
    const state: LocalSyncRecord = {
      id,
      category,
      stableId,
      localRevision:
        Math.max(
          previous?.localRevision ?? 0,
          "revision" in (value ?? {})
            ? Number((value as { revision: number }).revision)
            : 0,
        ) + 1,
      remoteRevision: previous?.remoteRevision ?? 0,
      resetGeneration:
        (previous?.resetGeneration ?? 0) +
        (category === "progress" && deleted ? 1 : 0),
      dirty: true,
      deleted,
      artifactStatus: previous?.artifactStatus ?? "available",
      updatedAt:
        "updatedAt" in (value ?? {})
          ? String((value as { updatedAt: string }).updatedAt)
          : new Date().toISOString(),
      deviceId: settings.deviceId,
    };
    records.put(state);
    // A draft goes to the account that claimed it, and so does its deletion.
    const eligible =
      category !== "draft" ||
      ((value ?? stored) as PackageDraft | undefined)?.owner?.userId ===
        settings.userId;
    if (settings.enabled && settings.userId && eligible)
      transaction
        .objectStore("syncOutbox")
        .put(queued(state) satisfies LocalSyncOutboxOperation);
    await done;
    this.notifySync("mutation");
    return value;
  }

  private async markSynced(
    category: SyncCategory,
    stableId: string,
    remoteRevision: number,
    localRevision: number,
    artifactStatus: LocalSyncRecord["artifactStatus"] = "available",
  ): Promise<void> {
    const id = `${category}:${stableId}`;
    const transaction = await this.transaction(
      ["syncRecords", "syncOutbox"],
      "readwrite",
    );
    const done = transactionDone(transaction);
    const records = transaction.objectStore("syncRecords");
    const previous = (await requestResult(records.get(id))) as
      | LocalSyncRecord
      | undefined;
    if (previous) {
      const { lastError: _lastError, ...state } = previous;
      void _lastError;
      // An edit made while the upload ran is not in the cloud yet.
      const dirty = previous.localRevision !== localRevision;
      records.put({
        ...state,
        remoteRevision,
        dirty,
        artifactStatus,
      } satisfies LocalSyncRecord);
      if (!dirty) transaction.objectStore("syncOutbox").delete(id);
    }
    await done;
    this.notifySync("state");
  }

  private async setRemoteRevision(
    category: SyncCategory,
    stableId: string,
    remoteRevision: number,
  ): Promise<void> {
    const transaction = await this.transaction("syncRecords", "readwrite");
    const done = transactionDone(transaction);
    const records = transaction.objectStore("syncRecords");
    const previous = (await requestResult(
      records.get(`${category}:${stableId}`),
    )) as LocalSyncRecord | undefined;
    if (previous) records.put({ ...previous, remoteRevision, dirty: true });
    await done;
  }

  private async applyRemote(
    category: SyncCategory,
    stableId: string,
    value: StoredValue | undefined,
    state: Pick<
      LocalSyncRecord,
      | "remoteRevision"
      | "resetGeneration"
      | "deleted"
      | "artifactStatus"
      | "updatedAt"
      | "deviceId"
    >,
    { expectedLocalRevision, queue = false }: ApplyRemoteOptions = {},
  ): Promise<boolean> {
    const id = `${category}:${stableId}`;
    const storeName = storeFor(category);
    const transaction = await this.transaction(
      [storeName, "syncRecords", "syncOutbox"],
      "readwrite",
    );
    const done = transactionDone(transaction);
    const records = transaction.objectStore("syncRecords");
    const previous = (await requestResult(records.get(id))) as
      | LocalSyncRecord
      | undefined;
    const localRevision = previous?.localRevision ?? 0;
    if (
      expectedLocalRevision !== undefined &&
      expectedLocalRevision !== localRevision
    ) {
      await done;
      return false;
    }
    const values = transaction.objectStore(storeName);
    if (state.deleted || !value) values.delete(stableId);
    else values.put(value);
    const next: LocalSyncRecord = {
      id,
      category,
      stableId,
      localRevision: Math.max(localRevision, state.remoteRevision) + 1,
      remoteRevision: state.remoteRevision,
      resetGeneration: state.resetGeneration,
      dirty: queue,
      deleted: state.deleted,
      artifactStatus: state.artifactStatus,
      updatedAt: state.updatedAt,
      deviceId: state.deviceId,
    };
    records.put(next);
    if (queue) transaction.objectStore("syncOutbox").put(queued(next));
    else transaction.objectStore("syncOutbox").delete(id);
    await done;
    this.notifySync(queue ? "mutation" : "state");
    return true;
  }

  /** Empties everything: courses, answers, drafts and what belongs to synchronization. */
  async clear(): Promise<void> {
    const names = [
      ...["drafts", "packages", "library", "progress", "compilations"],
      ...["syncSettings", "syncRecords", "syncOutbox", "syncConflicts"],
      "providerCredentials",
    ];
    const transaction = await this.transaction(names, "readwrite");
    const done = transactionDone(transaction);
    for (const name of names) transaction.objectStore(name).clear();
    await done;
    this.notifySync("state");
  }

  private async resetAccount(): Promise<void> {
    const transaction = await this.transaction(
      ["syncSettings", "syncRecords", "syncOutbox", "syncConflicts"],
      "readwrite",
    );
    const done = transactionDone(transaction);
    for (const name of ["syncRecords", "syncOutbox", "syncConflicts"])
      transaction.objectStore(name).clear();
    // A new device identity: what this browser wrote to the other account is not its history here.
    transaction.objectStore("syncSettings").put(newSettings());
    await done;
    this.notifySync("configuration");
  }

  private async failOutbox(
    operation: LocalSyncOutboxOperation,
    message: string,
  ): Promise<void> {
    const transaction = await this.transaction(
      ["syncRecords", "syncOutbox"],
      "readwrite",
    );
    const done = transactionDone(transaction);
    const outbox = transaction.objectStore("syncOutbox");
    const records = transaction.objectStore("syncRecords");
    const [current, record] = (await Promise.all([
      requestResult(outbox.get(operation.id)),
      requestResult(records.get(operation.id)),
    ])) as [LocalSyncOutboxOperation | undefined, LocalSyncRecord | undefined];
    // A newer edit replaced the operation while it ran, and gets its own attempts.
    if (current?.localRevision === operation.localRevision)
      outbox.put({
        ...operation,
        attempts: operation.attempts + 1,
        status: "failed",
        lastError: message,
      } satisfies LocalSyncOutboxOperation);
    if (record) records.put({ ...record, lastError: message });
    await done;
    this.notifySync("state");
  }

  private notifySync(reason: "configuration" | "mutation" | "state"): void {
    if (typeof dispatchEvent === "undefined") return;
    dispatchEvent(
      typeof CustomEvent === "undefined"
        ? new Event("theoria-sync-change")
        : new CustomEvent("theoria-sync-change", { detail: { reason } }),
    );
  }

  async resolveLibrarySource(
    entry: LibraryEntry,
  ): Promise<ResolvedLibrarySource> {
    const available = (archive: Blob): Blob => {
      if (archive.size === 0)
        throw new Error(
          "The course file is too large for account sync, so it is only on the device where it was added. Add the file here to open it.",
        );
      return archive;
    };
    if (entry.source.type === "package") {
      const record = await this.packages.get(entry.source.packageRecordId);
      if (!record)
        throw new Error("The saved source package is missing or corrupt.");
      return { archive: available(record.archive) };
    }
    const compilation = await this.compilations.get(entry.source.compilationId);
    if (!compilation?.sourceArchive) {
      throw new Error("The compilation source archive is missing or corrupt.");
    }
    return {
      archive: available(compilation.sourceArchive),
      compiledArtifact: compilation.compiledArtifact,
    };
  }

  async removeLearningPackage(entry: LibraryEntry): Promise<void> {
    await Promise.all([
      this.library.delete(entry.packageId),
      this.progress.delete(entry.packageId),
      entry.source.type === "package"
        ? this.packages.delete(entry.source.packageRecordId)
        : Promise.resolve(),
    ]);
  }
}
