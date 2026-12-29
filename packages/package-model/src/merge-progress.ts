import type { LearnerAssessmentState, LearnerProgress } from "./index";

const unionBooleans = (
  left: Readonly<Record<string, boolean>>,
  right: Readonly<Record<string, boolean>>,
): Readonly<Record<string, boolean>> => {
  const result = { ...left };
  for (const [key, value] of Object.entries(right))
    result[key] = Boolean(result[key] || value);
  return result;
};

const mergeRecords = <T>(
  left: Readonly<Record<string, T>> | undefined,
  right: Readonly<Record<string, T>> | undefined,
  merge: (left: T, right: T) => T,
): Record<string, T> => {
  const result: Record<string, T> = { ...left };
  for (const [key, value] of Object.entries(right ?? {}))
    result[key] = key in result ? merge(result[key]!, value) : value;
  return result;
};

const newestBy =
  <T>(time: (value: T) => string) =>
  (left: T, right: T): T =>
    time(left) >= time(right) ? left : right;

const betterAttempt = (
  left: LearnerAssessmentState,
  right: LearnerAssessmentState,
): boolean => {
  const rank = (value: LearnerAssessmentState) => [
    Number(value.passed === true),
    Number(!value.pendingManual),
    value.possible > 0 ? value.score : 0,
  ];
  const [a, b] = [rank(left), rank(right)];
  const different = a.findIndex((value, index) => value !== b[index]);
  return different < 0
    ? left.submittedAt >= right.submittedAt
    : a[different]! > b[different]!;
};

/** One record out of two copies of a learner's progress. Nothing a learner wrote is dropped. */
export function mergeProgress(
  local: LearnerProgress,
  remote: LearnerProgress,
): LearnerProgress {
  const localGeneration = local.resetGeneration ?? 0;
  const remoteGeneration = remote.resetGeneration ?? 0;
  if (localGeneration !== remoteGeneration)
    return localGeneration > remoteGeneration ? local : remote;

  const newer =
    local.updatedAt.localeCompare(remote.updatedAt) >= 0 ? local : remote;
  const questions = mergeRecords(
    local.questions,
    remote.questions,
    (left, right) => {
      const newest = left.updatedAt >= right.updatedAt ? left : right;
      return {
        // The verdict belongs to the answer it was given for, so it comes along with that answer.
        ...newest,
        complete: left.complete || right.complete,
        attempted: left.attempted || right.attempted,
        attempts: Math.max(left.attempts, right.attempts),
      };
    },
  );
  const assessments = mergeRecords(
    local.assessments,
    remote.assessments,
    (left, right) => ({
      // One attempt as a whole: mixing the numbers of two would make a score nobody got.
      ...(betterAttempt(left, right) ? left : right),
      attempts: Math.max(left.attempts, right.attempts),
    }),
  );
  const completedAt =
    local.completedAt && remote.completedAt
      ? local.completedAt > remote.completedAt
        ? local.completedAt
        : remote.completedAt
      : (local.completedAt ?? remote.completedAt);
  return {
    ...newer,
    revision: Math.max(local.revision, remote.revision) + 1,
    resetGeneration: localGeneration,
    questions,
    assessments,
    questionOrders: { ...remote.questionOrders, ...local.questionOrders },
    matchingOrders: { ...remote.matchingOrders, ...local.matchingOrders },
    orderingOrders: { ...remote.orderingOrders, ...local.orderingOrders },
    assignmentSubmissions: mergeRecords(
      local.assignmentSubmissions,
      remote.assignmentSubmissions,
      newestBy((item) => item.submittedAt),
    ),
    assignmentDrafts: mergeRecords(
      local.assignmentDrafts,
      remote.assignmentDrafts,
      newestBy((item) => item.updatedAt),
    ),
    reviews: mergeRecords(
      local.reviews,
      remote.reviews,
      newestBy((item) => item.updatedAt),
    ),
    bookmarks: mergeRecords(
      local.bookmarks,
      remote.bookmarks,
      newestBy((item) => item.removedAt ?? item.createdAt),
    ),
    activities: unionBooleans(local.activities, remote.activities),
    lessons: unionBooleans(local.lessons, remote.lessons),
    viewedActivities: unionBooleans(
      local.viewedActivities,
      remote.viewedActivities,
    ),
    manualCompletions: unionBooleans(
      local.manualCompletions,
      remote.manualCompletions,
    ),
    ...(completedAt ? { completedAt } : {}),
    startedAt:
      local.startedAt < remote.startedAt ? local.startedAt : remote.startedAt,
    lastOpenedAt:
      local.lastOpenedAt > remote.lastOpenedAt
        ? local.lastOpenedAt
        : remote.lastOpenedAt,
    updatedAt: new Date().toISOString(),
  };
}
