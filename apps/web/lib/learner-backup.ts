import { createLearnerBackup, type LearnerBackupRecord } from "@theoria/sync";

/** Saves learner records as a file, without needing the browser's storage to work. */
export function downloadLearnerBackup(
  records: readonly LearnerBackupRecord[],
): void {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(createLearnerBackup(records), null, 2)], {
      type: "application/json",
    }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `theoria-learning-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
