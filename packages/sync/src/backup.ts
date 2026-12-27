import type { LocalStore } from "@theoria/local-store";
import type { LearnerProgress } from "@theoria/package-model";
import { mergeProgress } from "./index";

const FORMAT = "theoria-learning-backup";

export interface LearnerBackupRecord {
  /** Only for people who read the file. */
  readonly title?: string;
  readonly progress: LearnerProgress;
}

export interface LearnerBackup {
  readonly format: typeof FORMAT;
  readonly version: 1;
  readonly createdAt: string;
  readonly records: readonly LearnerBackupRecord[];
}

/** Answers, scores, bookmarks and reviews. Course packages are not in it. */
export const createLearnerBackup = (
  records: readonly LearnerBackupRecord[],
): LearnerBackup => ({
  format: FORMAT,
  version: 1,
  createdAt: new Date().toISOString(),
  records,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const required = [
  "questions",
  "activities",
  "assessments",
  "lessons",
  "viewedActivities",
  "questionOrders",
  "matchingOrders",
  "orderingOrders",
  "manualCompletions",
  "assignmentSubmissions",
];
const optional = ["assignmentDrafts", "reviews", "bookmarks"];
const texts = [
  "packageId",
  "packageVersion",
  "contentId",
  "startedAt",
  "lastOpenedAt",
  "updatedAt",
];

const isProgress = (value: unknown): value is LearnerProgress =>
  isRecord(value) &&
  value.schema === 1 &&
  typeof value.revision === "number" &&
  texts.every((key) => typeof value[key] === "string") &&
  required.every((key) => isRecord(value[key])) &&
  optional.every((key) => value[key] === undefined || isRecord(value[key])) &&
  Object.values(value.questions as object).every(
    (item) => isRecord(item) && typeof item.updatedAt === "string",
  ) &&
  Object.values(value.assessments as object).every(
    (item) => isRecord(item) && typeof item.score === "number",
  );

/** Reads a backup file, or throws an error that says what is wrong with it. */
export function parseLearnerBackup(text: string): LearnerBackup {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("This file is not a Theoria learning backup.");
  }
  if (!isRecord(value) || value.format !== FORMAT)
    throw new Error("This file is not a Theoria learning backup.");
  if (value.version !== 1)
    throw new Error(
      "This backup was made by a newer version of Theoria. Update Theoria first.",
    );
  if (
    !Array.isArray(value.records) ||
    !value.records.every(
      (record) => isRecord(record) && isProgress(record.progress),
    )
  )
    throw new Error("This backup is damaged. Nothing was changed.");
  return value as unknown as LearnerBackup;
}

/** Adds a backup to what is here. Newer answers that are here already stay. */
export async function restoreLearnerBackup(
  store: Pick<LocalStore, "progress">,
  backup: LearnerBackup,
): Promise<readonly LearnerProgress["packageId"][]> {
  const restored: LearnerProgress["packageId"][] = [];
  for (const { progress } of backup.records) {
    const current = await store.progress.get(progress.packageId);
    await store.progress.put(
      current
        ? // Someone who restarted a course and restores a backup wants the answers back.
          mergeProgress(current, {
            ...progress,
            resetGeneration: current.resetGeneration ?? 0,
          })
        : progress,
    );
    restored.push(progress.packageId);
  }
  return restored;
}
