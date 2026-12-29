import {
  packageId,
  type LearnerAssessmentState,
  type LearnerBookmark,
  type LearnerProgress,
  type LearnerQuestionState,
  type LearnerReview,
  type PackageId,
} from "@theoria/package-model";
import {
  activityEvaluation,
  earnedPoints,
  evaluateQuestion,
  evaluateResponse,
  hasOwnInput,
  isManual,
  isScored,
  responseComplete,
  responseShapeFits,
} from "./evaluation";
import {
  activityKey,
  lessonsOf,
  questionFigure,
  questionKey,
  type ReaderActivity,
  type ReaderLesson,
  type ReaderQuestion,
  type ReaderStructure,
} from "./model";

const now = (): string => new Date().toISOString();

export function createProgress(
  localPackageId: PackageId,
  contentId: string,
  course: ReaderStructure,
): LearnerProgress {
  const timestamp = now();
  return {
    schema: 1,
    packageId: localPackageId,
    packageVersion: course.version,
    contentId,
    revision: 0,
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
    startedAt: timestamp,
    lastOpenedAt: timestamp,
    updatedAt: timestamp,
  };
}

const sameMembers = (
  left: readonly string[],
  right: readonly string[],
): boolean =>
  left.length === right.length &&
  new Set(left).size === left.length &&
  left.every((id) => right.includes(id));

/** Whether a stored answer still fits a question: after an update an option can be gone. */
export function responseFits(
  question: ReaderQuestion,
  response: unknown,
): boolean {
  if (response === undefined || response === null) return false;
  // A blank or half written answer still fits; one for another shape or another figure doesn't.
  if (hasOwnInput(question))
    return question.type === "expression" || question.type === "code"
      ? typeof response === "string"
      : responseShapeFits(question, response);
  const has = (items: readonly { readonly id: string }[] | undefined) =>
    new Set((items ?? []).map((item) => item.id));
  switch (question.type) {
    case "multiple_choice":
      return (
        typeof response === "string" && has(question.options).has(response)
      );
    case "true_false":
      return response === "true" || response === "false";
    case "multiple_select":
      return (
        Array.isArray(response) &&
        response.every((id) => has(question.options).has(id as string))
      );
    case "ordering":
      return (
        Array.isArray(response) &&
        sameMembers(response as string[], [...has(question.items)])
      );
    case "matching":
      return (
        typeof response === "object" &&
        !Array.isArray(response) &&
        Object.entries(response).every(
          ([premise, choice]) =>
            has(question.premises).has(premise) &&
            (!choice || has(question.responses).has(choice as string)),
        )
      );
    default:
      return typeof response === "string" || typeof response === "number";
  }
}

const only = <T>(
  values: Readonly<Record<string, T>> | undefined,
  keep: (key: string) => boolean,
): Record<string, T> =>
  Object.fromEntries(Object.entries(values ?? {}).filter(([key]) => keep(key)));

/**
 * Carries answers over to another version of a course. An answer stays when its lesson, activity and
 * question ids are still there and it still fits; answers that were checked are judged again by the
 * new version's key. A submitted score stays as the record of that attempt.
 */
export function carryProgress(
  previous: LearnerProgress,
  localPackageId: PackageId,
  contentId: string,
  course: ReaderStructure,
): LearnerProgress {
  const activities = new Map<string, ReaderActivity>();
  const questions = new Map<string, ReaderQuestion>();
  const lessons = new Set<string>();
  for (const lesson of lessonsOf(course)) {
    lessons.add(lesson.id);
    for (const activity of lesson.activities) {
      activities.set(activityKey(lesson.id, activity.id), activity);
      for (const question of activity.questions)
        questions.set(
          questionKey(lesson.id, activity.id, question.id),
          question,
        );
    }
  }
  const answers: Record<string, LearnerQuestionState> = {};
  for (const [key, state] of Object.entries(previous.questions)) {
    const question = questions.get(key);
    if (!question || !responseFits(question, state.response)) continue;
    const correct =
      state.checked && isScored(question)
        ? evaluateQuestion(question, state.response)
        : null;
    answers[key] = {
      ...state,
      correct,
      earned: correct === null ? null : earnedPoints(question, state.response),
    };
  }
  const place = previous.currentLessonId;
  const fresh = createProgress(localPackageId, contentId, course);
  return refreshAllCompletion(course, {
    ...fresh,
    questions: answers,
    assessments: only(
      previous.assessments,
      (key) => activities.get(key)?.type === "assessment",
    ),
    viewedActivities: only(previous.viewedActivities, (key) =>
      activities.has(key),
    ),
    // Orders that no longer fit are replaced by prepareActivity.
    questionOrders: only(previous.questionOrders, (key) => activities.has(key)),
    matchingOrders: only(previous.matchingOrders, (key) => questions.has(key)),
    orderingOrders: only(previous.orderingOrders, (key) => questions.has(key)),
    manualCompletions: only(
      previous.manualCompletions,
      (key) => activities.has(key) || questions.has(key),
    ),
    assignmentSubmissions: only(
      previous.assignmentSubmissions,
      (key) => activities.get(key)?.type === "assignment",
    ),
    assignmentDrafts: only(
      previous.assignmentDrafts,
      (key) => activities.get(key)?.type === "assignment",
    ),
    reviews: only(
      previous.reviews,
      (key) => activities.has(key) || questions.has(key),
    ),
    bookmarks: only(
      previous.bookmarks,
      (key) => activities.has(key) || lessons.has(key),
    ),
    ...(place && lessons.has(place) ? { currentLessonId: place } : {}),
    startedAt: previous.startedAt,
  });
}

/** Same content, whatever the order of the fields. */
export const sameContent = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true;
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    !left ||
    !right ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        key in right &&
        sameContent(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
        ),
    )
  );
};

/**
 * What a learner did in one version of a course, for the parts that another version has unchanged.
 * An answer to a question that was changed stays behind, and so does the score of a changed test.
 */
export function carryUnchanged(
  previous: LearnerProgress,
  previousCourse: ReaderStructure,
  localPackageId: PackageId,
  contentId: string,
  course: ReaderStructure,
): {
  readonly progress: LearnerProgress;
  /** Answers and assignments that come along, and those that don't. */
  readonly kept: number;
  readonly left: number;
} {
  const parts = (from: ReaderStructure) => {
    const found = new Map<string, unknown>();
    for (const lesson of lessonsOf(from))
      for (const activity of lesson.activities) {
        const { type, questions, submission, passing_score, rubric } = activity;
        const key = activityKey(lesson.id, activity.id);
        found.set(key, {
          type,
          questions,
          figures: questions.map(questionFigure),
          submission,
          passing_score,
          rubric,
          pool: activity.question_pool_size,
          // The text of an assignment is the task itself.
          task: type === "assignment" ? activity.content : undefined,
        });
        for (const question of questions)
          found.set(questionKey(lesson.id, activity.id, question.id), {
            question,
            // What a figure question asks is in its figure.
            figure: questionFigure(question),
          });
      }
    return found;
  };
  const before = parts(previousCourse);
  const after = parts(course);
  const same = (key: string): boolean =>
    after.has(key) && sameContent(before.get(key), after.get(key));
  const work = [
    ...Object.keys(previous.questions),
    ...Object.keys(previous.assignmentSubmissions),
    ...Object.keys(previous.assignmentDrafts ?? {}).filter(
      (key) => !previous.assignmentSubmissions[key],
    ),
  ];
  const kept = work.filter(same).length;
  return {
    kept,
    left: work.length - kept,
    progress: carryProgress(
      {
        ...previous,
        questions: only(previous.questions, same),
        assessments: only(previous.assessments, same),
        assignmentSubmissions: only(previous.assignmentSubmissions, same),
        assignmentDrafts: only(previous.assignmentDrafts, same),
        reviews: only(previous.reviews, same),
        manualCompletions: only(previous.manualCompletions, same),
        questionOrders: only(previous.questionOrders, same),
        matchingOrders: only(previous.matchingOrders, same),
        orderingOrders: only(previous.orderingOrders, same),
      },
      localPackageId,
      contentId,
      course,
    ),
  };
}

export function compatibleProgress(
  value: LearnerProgress | undefined,
  localPackageId: PackageId,
  contentId: string,
  course: ReaderStructure,
): LearnerProgress {
  if (value?.schema !== 1 || value.packageId !== localPackageId)
    return createProgress(localPackageId, contentId, course);
  // The same library entry with other content: keep what still fits instead of starting over.
  return value.contentId === contentId &&
    value.packageVersion === course.version
    ? value
    : carryProgress(value, localPackageId, contentId, course);
}

const changed = (
  state: LearnerProgress,
  patch: Partial<LearnerProgress>,
): LearnerProgress => {
  const timestamp = now();
  return {
    ...state,
    ...patch,
    revision: state.revision + 1,
    updatedAt: timestamp,
    lastOpenedAt: timestamp,
  };
};

const hash = (value: string): number => {
  let result = 2166136261;
  for (const character of value) {
    result ^= character.charCodeAt(0);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
};

const deterministicShuffle = (
  ids: readonly string[],
  seed: string,
  forbidden?: readonly string[],
): string[] => {
  const result = [...ids];
  let state = hash(seed) || 1;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    const value = result[index]!;
    result[index] = result[other]!;
    result[other] = value;
  }
  if (
    result.length > 1 &&
    forbidden &&
    result.every((value, index) => value === forbidden[index])
  ) {
    result.push(result.shift()!);
  }
  return result;
};

const newOrder = (
  state: LearnerProgress,
  key: string,
  activity: ReaderActivity,
): readonly string[] => {
  const ids = activity.questions.map((question) => question.id);
  return (
    activity.randomize
      ? deterministicShuffle(ids, `${state.contentId}:${key}:questions`)
      : ids
  ).slice(0, activity.question_pool_size ?? ids.length);
};

const orderFits = (
  order: readonly string[] | undefined,
  activity: ReaderActivity,
): order is readonly string[] => {
  const ids = new Set(activity.questions.map((question) => question.id));
  return (
    order !== undefined &&
    order.length ===
      Math.min(activity.question_pool_size ?? ids.size, ids.size) &&
    order.every((id) => ids.has(id))
  );
};

/** The questions this learner is given, in the order they are given. */
export function deliveredQuestions(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
): readonly ReaderQuestion[] {
  const key = activityKey(lessonId, activity.id);
  const saved = state.questionOrders[key];
  const order = orderFits(saved, activity)
    ? saved
    : newOrder(state, key, activity);
  const byId = new Map(activity.questions.map((item) => [item.id, item]));
  return order.map((id) => byId.get(id)!);
}

export function prepareActivity(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
): {
  readonly state: LearnerProgress;
  readonly questions: readonly ReaderQuestion[];
} {
  const key = activityKey(lessonId, activity.id);
  let questionOrders = state.questionOrders;
  if (!orderFits(questionOrders[key], activity))
    questionOrders = {
      ...questionOrders,
      [key]: newOrder(state, key, activity),
    };
  let matchingOrders = state.matchingOrders;
  let orderingOrders = state.orderingOrders;
  for (const question of activity.questions) {
    const qKey = questionKey(lessonId, activity.id, question.id);
    if (question.type === "matching") {
      const ids = (question.responses ?? []).map((response) => response.id);
      const answer = question.answer as Record<string, string> | undefined;
      if (!sameMembers(matchingOrders[qKey] ?? [], ids))
        matchingOrders = {
          ...matchingOrders,
          [qKey]: deterministicShuffle(
            ids,
            `${state.contentId}:${qKey}:matching`,
            answer
              ? (question.premises ?? []).map((premise) => answer[premise.id]!)
              : undefined,
          ),
        };
    }
    if (question.type === "ordering") {
      const ids = (question.items ?? []).map((item) => item.id);
      if (!sameMembers(orderingOrders[qKey] ?? [], ids))
        orderingOrders = {
          ...orderingOrders,
          [qKey]: deterministicShuffle(
            ids,
            `${state.contentId}:${qKey}:ordering`,
            Array.isArray(question.answer)
              ? (question.answer as string[])
              : undefined,
          ),
        };
    }
  }
  const next =
    questionOrders === state.questionOrders &&
    matchingOrders === state.matchingOrders &&
    orderingOrders === state.orderingOrders
      ? state
      : changed(state, { questionOrders, matchingOrders, orderingOrders });
  return {
    state: next,
    questions: deliveredQuestions(next, lessonId, activity),
  };
}

export function recordResponse(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
  question: ReaderQuestion,
  response: unknown,
): LearnerProgress {
  const key = questionKey(lessonId, activity.id, question.id);
  const previous = state.questions[key];
  const value: LearnerQuestionState = {
    response,
    complete: previous?.complete ?? false,
    // A verdict belongs to the answer it was given for.
    correct: null,
    attempted: true,
    checked: false,
    earned: null,
    attempts: previous?.attempts ?? 0,
    updatedAt: now(),
  };
  return refreshCompletion(
    changed(state, {
      questions: { ...state.questions, [key]: value },
      currentLessonId: lessonId,
    }),
    lessonId,
    activity,
  );
}

export function checkQuestion(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
  question: ReaderQuestion,
): {
  readonly state: LearnerProgress;
  readonly result: ReturnType<typeof evaluateResponse>;
} {
  const key = questionKey(lessonId, activity.id, question.id);
  const previous = state.questions[key];
  const response = previous?.response;
  const evaluated = evaluateResponse(
    question,
    response,
    activity.type === "practice" && isScored(question),
  );
  // An empty or unreadable answer is not an attempt and reveals nothing.
  if (!responseComplete(question, response))
    return { state, result: evaluated };
  const result =
    evaluated.complete && !isScored(question)
      ? {
          ...evaluated,
          feedback: [
            isManual(question)
              ? "Response submitted. Manual review is pending."
              : question.evaluation === "ungraded"
                ? "Ungraded response saved."
                : "Completion requirements met.",
          ],
        }
      : evaluated;
  const questions = {
    ...state.questions,
    [key]: {
      response,
      complete: (previous?.complete ?? false) || result.complete,
      correct: result.correct,
      attempted: true,
      checked: true,
      earned: result.earned,
      attempts: (previous?.attempts ?? 0) + 1,
      // The answer didn't change, so a review of it still stands.
      updatedAt: isManual(question) ? previous!.updatedAt : now(),
    },
  };
  return {
    state: refreshCompletion(changed(state, { questions }), lessonId, activity),
    result,
  };
}

/** Points a review gives out of the most it could, or undefined while it isn't finished. */
export function reviewPoints(
  course: ReaderStructure,
  lesson: ReaderLesson,
  rubricId: string | undefined,
  points: number,
  review: LearnerReview | undefined,
): { readonly earned: number; readonly possible: number } | undefined {
  if (!review) return undefined;
  const rubric = findRubric(course, lesson, rubricId);
  if (!rubric)
    return review.points === undefined
      ? undefined
      : {
          earned: Math.min(Math.max(review.points, 0), points),
          possible: points,
        };
  let earned = 0;
  let possible = 0;
  for (const criterion of rubric.criteria) {
    const level = criterion.levels.find(
      (item) => item.id === review.levels?.[criterion.id],
    );
    if (!level) return undefined;
    earned += level.points;
    possible += Math.max(...criterion.levels.map((item) => item.points));
  }
  return { earned, possible };
}

/** Section 16: a lesson's rubric shadows the package's rubric with the same id. */
export const findRubric = (
  course: ReaderStructure,
  lesson: ReaderLesson,
  id: string | undefined,
) =>
  id === undefined
    ? undefined
    : ((lesson.rubrics ?? []).find((item) => item.id === id) ??
      (course.rubrics ?? []).find((item) => item.id === id));

/** The learner's review of an answer, unless the answer changed after it. */
export function currentReview(
  state: LearnerProgress,
  key: string,
): LearnerReview | undefined {
  const review = state.reviews?.[key];
  const answered =
    state.questions[key]?.updatedAt ??
    state.assignmentSubmissions[key]?.submittedAt;
  return review && answered && review.updatedAt >= answered
    ? review
    : undefined;
}

/** A score from 0 to 1, or undefined when there were no points to earn: that is not a score of 0. */
export const assessmentScore = (
  assessment: LearnerAssessmentState,
): number | undefined =>
  assessment.possible > 0 ? assessment.score : undefined;

function withReviews(
  course: ReaderStructure,
  lesson: ReaderLesson,
  activity: ReaderActivity,
  state: LearnerProgress,
  assessment: LearnerAssessmentState,
): LearnerAssessmentState {
  const automatic = assessment.automatic ?? {
    earned: assessment.score * assessment.possible,
    possible: assessment.possible,
  };
  let { earned, possible } = automatic;
  let pendingManual = false;
  let selfReviewed = false;
  for (const question of deliveredQuestions(state, lesson.id, activity)) {
    // Without points it changes no score, so nothing waits for it.
    if (!isManual(question) || question.points === 0) continue;
    const points = reviewPoints(
      course,
      lesson,
      question.rubric,
      question.points,
      currentReview(state, questionKey(lesson.id, activity.id, question.id)),
    );
    if (!points) {
      pendingManual ||= question.required;
      continue;
    }
    selfReviewed = true;
    if (points.possible > 0) {
      earned += (points.earned / points.possible) * question.points;
      possible += question.points;
    }
  }
  if (pendingManual) ({ earned, possible } = automatic);
  const score = possible > 0 ? earned / possible : 0;
  return {
    submitted: true,
    score,
    possible,
    passed:
      pendingManual || activity.passing_score === undefined || possible === 0
        ? null
        : score >= activity.passing_score,
    pendingManual,
    ...(selfReviewed && !pendingManual ? { selfReviewed: true } : {}),
    automatic,
    attempts: assessment.attempts,
    submittedAt: assessment.submittedAt,
  };
}

/** Stores the learner's own review of a written answer or an assignment. */
export function saveReview(
  state: LearnerProgress,
  course: ReaderStructure,
  lesson: ReaderLesson,
  activity: ReaderActivity,
  question: ReaderQuestion | undefined,
  review: Omit<LearnerReview, "updatedAt">,
): LearnerProgress {
  const aKey = activityKey(lesson.id, activity.id);
  const key = question
    ? questionKey(lesson.id, activity.id, question.id)
    : aKey;
  let next = changed(state, {
    reviews: { ...state.reviews, [key]: { ...review, updatedAt: now() } },
  });
  const assessment = next.assessments[aKey];
  if (question && assessment)
    next = {
      ...next,
      assessments: {
        ...next.assessments,
        [aKey]: withReviews(course, lesson, activity, next, assessment),
      },
    };
  return refreshCompletion(next, lesson.id, activity);
}

export function toggleBookmark(
  state: LearnerProgress,
  key: string,
): LearnerProgress {
  const existing = state.bookmarks?.[key];
  const bookmark: LearnerBookmark =
    existing && !existing.removedAt
      ? { ...existing, removedAt: now() }
      : { createdAt: now() };
  return changed(state, {
    bookmarks: { ...state.bookmarks, [key]: bookmark },
  });
}

export const isBookmarked = (state: LearnerProgress, key: string): boolean => {
  const bookmark = state.bookmarks?.[key];
  return bookmark !== undefined && !bookmark.removedAt;
};

export function submitAssessment(
  state: LearnerProgress,
  course: ReaderStructure,
  lesson: ReaderLesson,
  activity: ReaderActivity,
): {
  readonly state: LearnerProgress;
  readonly outcome:
    | { readonly status: "incomplete"; readonly missing: readonly string[] }
    | {
        readonly status: "submitted";
        readonly assessment: LearnerAssessmentState;
      };
} {
  const prepared = prepareActivity(state, lesson.id, activity);
  state = prepared.state;
  const missing = prepared.questions.filter(
    (question) =>
      question.required &&
      !evaluateResponse(
        question,
        state.questions[questionKey(lesson.id, activity.id, question.id)]
          ?.response,
        false,
      ).complete,
  );
  if (missing.length) {
    return {
      state,
      outcome: {
        status: "incomplete",
        missing: missing.map((item) => item.id),
      },
    };
  }
  let earned = 0;
  let possible = 0;
  const questions = { ...state.questions };
  for (const question of prepared.questions) {
    const key = questionKey(lesson.id, activity.id, question.id);
    const previous = questions[key];
    // An optional question that was left alone is neither an attempt nor a mistake.
    if (!responseComplete(question, previous?.response)) continue;
    const response = previous!.response;
    const result = evaluateResponse(question, response, false);
    if (isScored(question) && question.points > 0) {
      possible += question.points;
      earned += result.earned ?? 0;
    }
    questions[key] = {
      response,
      complete: result.complete,
      correct: result.correct,
      attempted: true,
      checked: !isManual(question),
      earned: result.earned,
      attempts: previous!.attempts + 1,
      updatedAt: isManual(question) ? previous!.updatedAt : now(),
    };
  }
  const key = activityKey(lesson.id, activity.id);
  const next = changed(state, { questions });
  const assessment = withReviews(course, lesson, activity, next, {
    submitted: true,
    score: 0,
    possible: 0,
    passed: null,
    pendingManual: false,
    automatic: { earned, possible },
    attempts: (state.assessments[key]?.attempts ?? 0) + 1,
    submittedAt: now(),
  });
  return {
    state: refreshCompletion(
      { ...next, assessments: { ...next.assessments, [key]: assessment } },
      lesson.id,
      activity,
    ),
    outcome: { status: "submitted", assessment },
  };
}

export function markActivityComplete(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
  /** Mark this question of the activity instead of the activity. */
  questionId?: string,
): LearnerProgress {
  const key = activityKey(lessonId, activity.id);
  const marked = questionId
    ? questionKey(lessonId, activity.id, questionId)
    : key;
  return refreshCompletion(
    changed(state, {
      manualCompletions: { ...state.manualCompletions, [marked]: true },
      viewedActivities: { ...state.viewedActivities, [key]: true },
    }),
    lessonId,
    activity,
  );
}

export function markActivityViewed(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
): LearnerProgress {
  const key = activityKey(lessonId, activity.id);
  if (state.viewedActivities[key]) return state;
  return refreshCompletion(
    changed(state, {
      viewedActivities: { ...state.viewedActivities, [key]: true },
      currentLessonId: lessonId,
    }),
    lessonId,
    activity,
  );
}

type AssignmentResponse = {
  readonly text?: string;
  readonly url?: string;
  readonly files: readonly {
    readonly name: string;
    readonly size: number;
    readonly type: string;
  }[];
};

const mediaTypeFits = (type: string, accepted: readonly string[]): boolean =>
  accepted.some((pattern) => {
    const wanted = pattern.toLowerCase();
    const actual = type.toLowerCase();
    return wanted.endsWith("/*")
      ? actual.startsWith(wanted.slice(0, -1))
      : wanted === "*/*" || wanted === actual;
  });

/** What still has to change before an assignment can be handed in. */
export function submissionProblem(
  activity: ReaderActivity,
  response: AssignmentResponse,
): string | undefined {
  const rules = activity.submission;
  const modes = rules?.modes ?? [];
  const { files } = response;
  if (modes.includes("url") && response.url?.trim()) {
    let valid = false;
    try {
      valid = ["http:", "https:"].includes(
        new URL(response.url.trim()).protocol,
      );
    } catch {
      // Reported below.
    }
    if (!valid) return "Enter a full web address that starts with https://.";
  }
  if (modes.includes("file")) {
    const minimum = rules?.minimum_files ?? 0;
    const maximum = rules?.maximum_files ?? Infinity;
    if (files.length < minimum)
      return `Choose at least ${minimum} file${minimum === 1 ? "" : "s"}. Chosen: ${files.length}.`;
    if (files.length > maximum)
      return `Choose at most ${maximum} file${maximum === 1 ? "" : "s"}. Chosen: ${files.length}.`;
    const size = rules?.maximum_file_size;
    const large = size && files.find((file) => file.size > size);
    if (large) return `${large.name} is larger than ${size} bytes.`;
    const accepted = rules?.accepted_media_types;
    // A browser leaves the type empty when it doesn't know the file; that can't be judged.
    const other =
      accepted?.length &&
      files.find((file) => file.type && !mediaTypeFits(file.type, accepted));
    if (other)
      return `${other.name} is not an accepted file type (${accepted.join(", ")}).`;
  }
  const given =
    (modes.includes("text") && response.text?.trim()) ||
    (modes.includes("url") && response.url?.trim()) ||
    (modes.includes("file") && files.length);
  return given ? undefined : "Add your response before submitting.";
}

/** Keeps assignment text while it is written, so that leaving the lesson doesn't lose it. */
export function draftAssignment(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
  draft: { readonly text: string; readonly url: string },
): LearnerProgress {
  return changed(state, {
    assignmentDrafts: {
      ...state.assignmentDrafts,
      [activityKey(lessonId, activity.id)]: { ...draft, updatedAt: now() },
    },
    currentLessonId: lessonId,
  });
}

export function submitAssignment(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
  response: AssignmentResponse,
): {
  readonly state: LearnerProgress;
  readonly complete: boolean;
  readonly message: string;
} {
  const problem = submissionProblem(activity, response);
  const complete = problem === undefined;
  const key = activityKey(lessonId, activity.id);
  const submissions = complete
    ? {
        ...state.assignmentSubmissions,
        [key]: { ...response, submittedAt: now() },
      }
    : state.assignmentSubmissions;
  const next = refreshCompletion(
    changed(state, { assignmentSubmissions: submissions }),
    lessonId,
    activity,
  );
  return {
    state: next,
    complete,
    message:
      problem ??
      (activityEvaluation(activity) === "manual"
        ? "Submitted locally. Manual or host-platform review remains pending."
        : "Submitted locally."),
  };
}

type Condition = {
  readonly activity?: string;
  readonly question?: string;
  readonly requirement?: string;
  readonly minimum_score?: number;
};
type Expression = NonNullable<ReaderLesson["completion"]>;

const targetOf = (
  lesson: ReaderLesson,
  condition: Condition,
): ReaderActivity | undefined =>
  condition.activity
    ? lesson.activities.find((item) => item.id === condition.activity)
    : lesson.activities.find((item) =>
        item.questions.some((question) => question.id === condition.question),
      );

/** False for a condition on a question that the draw from a pool didn't give this learner. */
const applies = (
  state: LearnerProgress,
  lesson: ReaderLesson,
  condition: Condition,
): boolean => {
  const activity = targetOf(lesson, condition);
  return (
    !condition.question ||
    !activity ||
    deliveredQuestions(state, lesson.id, activity).some(
      (question) => question.id === condition.question,
    )
  );
};

function conditionMet(
  state: LearnerProgress,
  lesson: ReaderLesson,
  condition: Condition,
): boolean {
  const activity = targetOf(lesson, condition);
  if (!activity) return false;
  const aKey = activityKey(lesson.id, activity.id);
  const assessment = state.assessments[aKey];
  const targets = deliveredQuestions(state, lesson.id, activity).filter(
    (question) => !condition.question || question.id === condition.question,
  );
  const stateOf = (question: ReaderQuestion) =>
    state.questions[questionKey(lesson.id, activity.id, question.id)];
  const required = condition.question
    ? targets
    : targets.filter((question) => question.required);
  switch (condition.requirement) {
    case "viewed":
      return Boolean(state.viewedActivities[aKey]);
    case "attempted":
      return activity.type === "assignment"
        ? Boolean(state.assignmentSubmissions[aKey])
        : targets.some((question) => stateOf(question)?.attempted);
    case "answered":
      return activity.type === "assignment"
        ? Boolean(state.assignmentSubmissions[aKey])
        : required.every(
            (question) =>
              evaluateResponse(question, stateOf(question)?.response, false)
                .complete,
          );
    case "submitted":
      if (activity.type === "assignment")
        return Boolean(state.assignmentSubmissions[aKey]);
      if (activity.type === "assessment") return Boolean(assessment?.submitted);
      return (
        targets.length > 0 &&
        required.every((question) => (stateOf(question)?.attempts ?? 0) > 0)
      );
    case "passed": {
      if (condition.question || activity.type !== "assessment")
        return (
          required.length > 0 &&
          required.every((question) => stateOf(question)?.correct === true)
        );
      if (!assessment || assessment.pendingManual || !assessment.possible)
        return false;
      const minimum = condition.minimum_score;
      return (
        assessment.passed !== false &&
        (minimum === undefined
          ? assessment.passed === true
          : assessment.score >= minimum)
      );
    }
    case "manually_marked_complete":
      return Boolean(
        state.manualCompletions[
          condition.question
            ? questionKey(lesson.id, activity.id, condition.question)
            : aKey
        ],
      );
    default:
      return false;
  }
}

function expressionMet(
  state: LearnerProgress,
  lesson: ReaderLesson,
  expression: Expression,
  depth = 1,
): boolean {
  if (depth > 8) return false;
  const entries = (expression.all ?? expression.any ?? []).filter(
    (entry) => !("requirement" in entry) || applies(state, lesson, entry),
  );
  if (!entries.length) return false;
  const met = (entry: Expression | Condition) =>
    "requirement" in entry
      ? conditionMet(state, lesson, entry)
      : expressionMet(state, lesson, entry as Expression, depth + 1);
  return expression.any ? entries.some(met) : entries.every(met);
}

/** Whether a completion rule waits for the learner to mark this activity or question by hand. */
export function needsManualMark(
  expression: Expression | undefined,
  target: { readonly activity?: string; readonly question?: string },
): boolean {
  return (expression?.all ?? expression?.any ?? []).some((entry) =>
    "requirement" in entry
      ? entry.requirement === "manually_marked_complete" &&
        (target.question
          ? entry.question === target.question
          : entry.activity === target.activity)
      : needsManualMark(entry as Expression, target),
  );
}

function activityComplete(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
): boolean {
  const key = activityKey(lessonId, activity.id);
  if (activity.type === "notes") return Boolean(state.manualCompletions[key]);
  if (activity.type === "assignment")
    return Boolean(state.assignmentSubmissions[key]);
  if (activity.type === "assessment") {
    const assessment = state.assessments[key];
    if (!assessment?.submitted) return false;
    // With nothing to earn there is nothing to pass.
    return (
      activity.passing_score === undefined ||
      assessment.passed === true ||
      (!assessment.pendingManual && !assessment.possible)
    );
  }
  const required = deliveredQuestions(state, lessonId, activity).filter(
    (question) => question.required,
  );
  const evaluation = activityEvaluation(activity);
  if (evaluation === "ungraded" && state.manualCompletions[key]) return true;
  if (!required.length) return Boolean(state.viewedActivities[key]);
  return required.every((question) => {
    const item =
      state.questions[questionKey(lessonId, activity.id, question.id)];
    if (!item) return false;
    if (evaluation === "completion" || question.evaluation === "completion")
      return item.complete;
    if (evaluation === "ungraded" || question.evaluation === "ungraded")
      return responseComplete(question, item.response);
    // Editing an answer after it was checked doesn't undo the work.
    return (
      (item.checked || item.attempts > 0) &&
      responseComplete(question, item.response)
    );
  });
}

export function refreshAllCompletion(
  course: ReaderStructure,
  state: LearnerProgress,
): LearnerProgress {
  const activities: Record<string, boolean> = {};
  const lessons: Record<string, boolean> = {};
  for (const lesson of lessonsOf(course)) {
    for (const activity of lesson.activities) {
      activities[activityKey(lesson.id, activity.id)] = activityComplete(
        state,
        lesson.id,
        activity,
      );
    }
    lessons[lesson.id] = lesson.completion
      ? expressionMet(state, lesson, lesson.completion)
      : lesson.activities.every(
          (activity) => activities[activityKey(lesson.id, activity.id)],
        );
  }
  const complete =
    lessonsOf(course).length > 0 && Object.values(lessons).every(Boolean);
  return {
    ...state,
    activities,
    lessons,
    ...(complete && !state.completedAt ? { completedAt: now() } : {}),
  };
}

function refreshCompletion(
  state: LearnerProgress,
  lessonId: string,
  activity: ReaderActivity,
): LearnerProgress {
  const key = activityKey(lessonId, activity.id);
  return {
    ...state,
    activities: {
      ...state.activities,
      [key]: activityComplete(state, lessonId, activity),
    },
  };
}

export function coursePercent(
  course: ReaderStructure,
  state: LearnerProgress,
): number {
  const lessons = lessonsOf(course);
  return lessons.length
    ? Math.round(
        (lessons.filter((lesson) => state.lessons[lesson.id]).length /
          lessons.length) *
          100,
      )
    : 0;
}

export function localPackageId(
  manifestId: string,
  version: string,
  checksum: string,
): PackageId {
  return packageId(`${manifestId}@${version}:${checksum.slice(0, 12)}`);
}
