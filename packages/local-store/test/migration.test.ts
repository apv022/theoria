import assert from "node:assert/strict";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";
import {
  packageId,
  type CompilationRecord,
  type LearnerProgress,
  type PackageDraft,
} from "@theoria/package-model";
import { IndexedDbLocalStore } from "../src/index";

const openV2 = (factory: IDBFactory, name: string): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = factory.open(name, 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore("drafts", { keyPath: "id" });
      database.createObjectStore("packages", { keyPath: "id" });
      database.createObjectStore("library", { keyPath: "packageId" });
      database.createObjectStore("progress", { keyPath: "packageId" });
      const compilations = database.createObjectStore("compilations", {
        keyPath: "id",
      });
      compilations.createIndex("createdAt", "createdAt");
      compilations.createIndex("sourceChecksum", "sourceChecksum");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });

test("v2 to v5 migration preserves compilation history and adds no destructive changes", async () => {
  const factory = new IDBFactory();
  const name = "migration-test";
  const database = await openV2(factory, name);
  const record = {
    id: "compile-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    sourceChecksum: "abc",
    sourceArchive: new Blob(["source"]),
    compiledArtifact: new Blob(["compiled"]),
  } as CompilationRecord;
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("compilations", "readwrite");
    transaction.objectStore("compilations").put(record);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();

  const store = new IndexedDbLocalStore(name, factory);
  assert.equal(
    (await store.compilations.get("compile-1"))?.sourceChecksum,
    "abc",
  );

  const progress = {
    schema: 1,
    packageId: packageId("package"),
    packageVersion: "1.0.0",
    contentId: "checksum",
    revision: 1,
    questions: {},
    activities: {},
    assessments: {},
    lessons: {},
    viewedActivities: {},
    questionOrders: {},
    matchingOrders: {},
    orderingOrders: {},
    manualCompletions: {},
    assignmentSubmissions: {},
    startedAt: "2026-01-01T00:00:00.000Z",
    lastOpenedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } satisfies LearnerProgress;
  await store.progress.put(progress);
  assert.deepEqual(await store.progress.get(progress.packageId), progress);
});

test("v3 to v5 migration preserves every existing store and draft byte", async () => {
  const factory = new IDBFactory();
  const name = "draft-migration-test";
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("drafts", { keyPath: "id" });
      db.createObjectStore("packages", { keyPath: "id" });
      db.createObjectStore("library", { keyPath: "packageId" });
      db.createObjectStore("progress", { keyPath: "packageId" });
      db.createObjectStore("compilations", { keyPath: "id" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  const legacy = {
    id: "legacy-draft",
    title: "Legacy",
    kind: "course",
    mcf: "1.1",
    updatedAt: "2026-01-01T00:00:00.000Z",
    sourceFiles: ["manifest.yaml"],
    validation: { state: "unchecked", diagnostics: [] },
  };
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("drafts", "readwrite");
    transaction.objectStore("drafts").put(legacy);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
  const store = new IndexedDbLocalStore(name, factory);
  assert.deepEqual(await store.drafts.get("legacy-draft" as never), legacy);
  assert.deepEqual(await store.sync.counts(), {
    drafts: 1,
    library: 0,
    progress: 0,
    compilations: 0,
    localPackages: 0,
  });
  assert.equal((await store.sync.settings()).enabled, false);
  assert.deepEqual(await store.sync.outbox(), []);
});

test("v4 to v5 adds durable sync stores without claiming or queuing local data", async () => {
  const factory = new IDBFactory();
  const name = "sync-migration-test";
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, 4);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("drafts", { keyPath: "id" });
      db.createObjectStore("packages", { keyPath: "id" });
      db.createObjectStore("library", { keyPath: "packageId" });
      db.createObjectStore("progress", { keyPath: "packageId" });
      db.createObjectStore("compilations", { keyPath: "id" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  const localOnly = {
    schema: 1,
    id: "unclaimed",
    title: "Unclaimed",
    kind: "lesson",
    mcf: "1.1",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    revision: 1,
    sourceFiles: [],
  };
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("drafts", "readwrite");
    transaction.objectStore("drafts").put(localOnly);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();

  const store = new IndexedDbLocalStore(name, factory);
  assert.deepEqual(await store.drafts.get("unclaimed" as never), localOnly);
  assert.equal((await store.sync.settings()).enabled, false);
  assert.equal((await store.sync.records()).length, 0);
  assert.equal((await store.sync.outbox()).length, 0);
});

test("two tabs that change one record at the same time both keep their change", async () => {
  const factory = new IDBFactory();
  const [first, second] = [
    new IndexedDbLocalStore("two-tabs", factory),
    new IndexedDbLocalStore("two-tabs", factory),
  ];
  const id = packageId("shared");
  const add = (store: IndexedDbLocalStore, name: string) =>
    store.progress.update(id, (stored) => ({
      ...((stored ?? { packageId: id }) as LearnerProgress),
      viewedActivities: { ...stored?.viewedActivities, [name]: true },
    }));
  await Promise.all([
    add(first, "one"),
    add(second, "two"),
    add(first, "three"),
  ]);
  assert.deepEqual((await first.progress.get(id))?.viewedActivities, {
    one: true,
    two: true,
    three: true,
  });
  const [left, right] = await Promise.all([
    first.sync.settings(),
    second.sync.settings(),
  ]);
  assert.equal(left.deviceId, right.deviceId);
});

test("a change that throws leaves the record alone", async () => {
  const store = new IndexedDbLocalStore("throwing", new IDBFactory());
  const id = packageId("kept");
  await store.progress.put({ packageId: id, revision: 1 } as LearnerProgress);
  await assert.rejects(
    store.progress.update(id, () => {
      throw new Error("no");
    }),
    /no/,
  );
  assert.equal((await store.progress.get(id))?.revision, 1);
});

test("an upgrade or a deletion elsewhere isn't blocked by an open store", async () => {
  const factory = new IDBFactory();
  const store = new IndexedDbLocalStore("upgrade", factory);
  await store.progress.list();
  await new Promise<void>((resolve, reject) => {
    const request = factory.deleteDatabase("upgrade");
    request.onsuccess = () => resolve();
    request.onblocked = () => reject(new Error("blocked"));
  });
  assert.deepEqual(await store.progress.list(), []);
});

test("a draft that changed in another tab is not overwritten", async () => {
  const store = new IndexedDbLocalStore("draft-tabs", new IDBFactory());
  const draft = (updatedAt: string, revision: number) =>
    ({ id: "draft", updatedAt, revision }) as unknown as PackageDraft;
  const opened = draft("2026-01-01T00:00:00.000Z", 1);
  await store.drafts.put(opened);
  const mine = draft("2026-01-01T00:00:01.000Z", 2);
  const theirs = draft("2026-01-01T00:00:02.000Z", 2);
  assert.equal(await store.drafts.putIfUnchanged(theirs, opened), true);
  assert.equal(await store.drafts.putIfUnchanged(mine, opened), false);
  assert.deepEqual(await store.drafts.get(opened.id), theirs);
  await store.drafts.delete(opened.id);
  assert.equal(await store.drafts.putIfUnchanged(mine, theirs), false);
  assert.equal(await store.drafts.get(opened.id), undefined);
});

test("clearing leaves nothing of anyone behind", async () => {
  const store = new IndexedDbLocalStore("clearing", new IDBFactory());
  const device = (await store.sync.settings()).deviceId;
  await store.sync.configure({ enabled: true, userId: "someone" });
  await store.progress.put({
    packageId: packageId("mine"),
    revision: 1,
  } as LearnerProgress);
  await store.drafts.put({
    id: "draft",
    revision: 1,
  } as unknown as PackageDraft);
  await store.clear();
  assert.deepEqual(await store.progress.list(), []);
  assert.deepEqual(await store.drafts.list(), []);
  const settings = await store.sync.settings();
  assert.equal(settings.enabled, false);
  assert.equal(settings.userId, undefined);
  assert.notEqual(settings.deviceId, device);
});
