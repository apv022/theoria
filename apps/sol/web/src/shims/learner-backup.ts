/** Backups are made by the program here (Settings), with everything in them. */
export const downloadLearnerBackup = (): void => {
  // Not Next.js: this page has its own router.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  location.assign("/x/backup");
};
