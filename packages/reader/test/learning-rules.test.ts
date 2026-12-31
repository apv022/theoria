import assert from "node:assert/strict";
import test from "node:test";
import { packageId } from "@theoria/package-model";
import {
  activityEvaluation,
  activityParts,
  assessmentScore,
  carryProgress,
  checkQuestion,
  compatibleProgress,
  courseSearchIndex,
  createProgress,
  deliveredQuestions,
  isBookmarked,
  lessonsOf,
  markActivityComplete,
  markActivityViewed,
  needsManualMark,
  prepareActivity,
  questionKey,
  recordResponse,
  refreshAllCompletion,
  saveReview,
  searchCourse,
  submissionProblem,
  submitAssessment,
  toggleBookmark,
  type ReaderActivity,
  type ReaderLesson,
  type ReaderQuestion,
  type ReaderStructure,
} from "../src/index";

const id = packageId("local");
const choice = (name: string, answer = "a"): ReaderQuestion =>
  ({
    id: name,
    type: "multiple_choice",
    prompt: `Prompt ${name}`,
    points: 1,
    required: true,
    evaluation: "automatic",
    answer,
    options: [
      { id: "a", text: "A" },
      { id: "b", text: "B" },
    ],
  }) as ReaderQuestion;
const essay = (patch: Partial<ReaderQuestion> = {}): ReaderQuestion =>
  ({
    id: "essay",
    type: "essay",
    prompt: "Explain",
    points: 2,
    required: true,
    evaluation: "manual",
    ...patch,
  }) as ReaderQuestion;
const activity = (patch: Partial<ReaderActivity>): ReaderActivity =>
  ({
    id: "work",
    type: "practice",
    content: "",
    questions: [],
    ...patch,
  }) as ReaderActivity;
const courseOf = (
  activities: readonly ReaderActivity[],
  completion?: ReaderLesson["completion"],
  version = "1.0.0",
): ReaderStructure =>
  ({
    id: "course",
    title: "Course",
    version,
    mcf: "1.1",
    kind: "course",
    language: "en",
    root: "",
    assets: [],
    rubrics: [
      {
        id: "r",
        title: "Rubric",
        criteria: [
          {
            id: "reason",
            description: "Reasoning",
            levels: [
              { id: "full", description: "Full", points: 4 },
              { id: "none", description: "None", points: 0 },
            ],
          },
        ],
      },
    ],
    chapters: [
      {
        id: "c",
        title: "C",
        source: "",
        lessons: [
          {
            id: "l",
            title: "Limits",
            source: "l.mcf",
            activities,
            ...(completion ? { completion } : {}),
          },
        ],
      },
    ],
  }) as unknown as ReaderStructure;
const lessonOf = (course: ReaderStructure) => lessonsOf(course)[0]!;
const start = (course: ReaderStructure) =>
  createProgress(id, "checksum", course);
const done = (
  course: ReaderStructure,
  state: ReturnType<typeof createProgress>,
) => refreshAllCompletion(course, state).lessons.l;

test("a shuffled activity is delivered in its shuffled order", () => {
  const questions = ["q1", "q2", "q3", "q4", "q5", "q6"].map((name) =>
    choice(name),
  );
  const shuffled = activity({ randomize: true, questions });
  const state = prepareActivity(start(courseOf([shuffled])), "l", shuffled);
  const ids = state.questions.map((item) => item.id);
  assert.notDeepEqual(
    ids,
    questions.map((item) => item.id),
  );
  assert.deepEqual(
    [...ids].sort(),
    questions.map((item) => item.id),
  );
  assert.deepEqual(ids, state.state.questionOrders["l:work"]);
  assert.deepEqual(
    ids,
    deliveredQuestions(state.state, "l", shuffled).map((item) => item.id),
  );
});

test("questions keep their places between the paragraphs", () => {
  const questions = [choice("q1"), choice("q2"), choice("q3")];
  const mixed = activity({
    questions,
    content: [
      "Before [one].",
      '<div data-mcf-question="q1"></div>',
      "Between.",
      '<div data-mcf-question="q2"></div>',
      '<div data-mcf-question="q3"></div>',
      "````",
      '<div data-mcf-question="q1"></div>',
      "````",
      '<div data-mcf-question-ref="bank.one:q9"></div>',
      "",
      "[one]: https://example.com",
    ].join("\n"),
  });
  const shape = (delivered?: readonly ReaderQuestion[]) =>
    activityParts(mixed, delivered).map((part) =>
      part.type === "question"
        ? part.question.id
        : part.type === "text"
          ? part.source.split("\n")[0]
          : part.type === "missing-question"
            ? `${part.bank}/${part.question}`
            : part.type,
    );
  assert.deepEqual(shape(), [
    "Before [one].",
    "q1",
    "Between.",
    "q2",
    "q3",
    "````",
    "bank.one/q9",
    "",
  ]);
  // Drawn and shuffled: q3 takes the first drawn place, q1 the second.
  assert.deepEqual(shape([questions[2]!, questions[0]!]), [
    "Before [one].",
    "q3",
    "Between.",
    "q1",
    "````",
    "bank.one/q9",
    "",
  ]);
  const text = activityParts(mixed)[0]!;
  assert.match(text.type === "text" ? text.source : "", /\[one\]: https/);
});

test("changing an answer takes back its verdict but not the completed work", () => {
  const work = activity({ questions: [choice("q")] });
  const course = courseOf([work]);
  const q = work.questions[0]!;
  let state = recordResponse(start(course), "l", work, q, "a");
  state = checkQuestion(state, "l", work, q).state;
  assert.equal(state.questions["l:work:q"]?.correct, true);
  state = recordResponse(state, "l", work, q, "b");
  const after = state.questions["l:work:q"]!;
  assert.deepEqual(
    [after.checked, after.correct, after.earned],
    [false, null, null],
  );
  assert.equal(done(course, state), true);
});

test("checking an empty answer is not an attempt and reveals nothing", () => {
  const work = activity({ questions: [choice("q")] });
  const { state, result } = checkQuestion(
    start(courseOf([work])),
    "l",
    work,
    work.questions[0]!,
  );
  assert.equal(state.questions["l:work:q"], undefined);
  assert.match(result.feedback[0]!, /response/);
});

test("a reflection in an assessment doesn't hold back the final score", () => {
  const reflection = {
    ...essay({ id: "why", type: "open_response", minimum_words: 2 }),
    evaluation: "completion",
  } as ReaderQuestion;
  const exam = activity({
    type: "assessment",
    passing_score: 0.5,
    questions: [choice("q"), reflection],
  });
  const course = courseOf([exam]);
  let state = recordResponse(start(course), "l", exam, exam.questions[0]!, "a");
  state = recordResponse(state, "l", exam, reflection, "short");
  const early = submitAssessment(state, course, lessonOf(course), exam);
  assert.deepEqual(early.outcome, { status: "incomplete", missing: ["why"] });
  state = recordResponse(state, "l", exam, reflection, "long enough");
  const { outcome, state: after } = submitAssessment(
    state,
    course,
    lessonOf(course),
    exam,
  );
  assert.ok(outcome.status === "submitted");
  assert.equal(outcome.assessment.pendingManual, false);
  assert.equal(outcome.assessment.passed, true);
  assert.equal(outcome.assessment.score, 1);
  assert.equal(done(course, after), true);
});

test("an assessment without points has no score, not a score of zero", () => {
  const exam = activity({
    type: "assessment",
    passing_score: 0.5,
    questions: [{ ...choice("q"), points: 0 } as ReaderQuestion],
  });
  const course = courseOf([exam]);
  const state = recordResponse(
    start(course),
    "l",
    exam,
    exam.questions[0]!,
    "b",
  );
  const { outcome } = submitAssessment(state, course, lessonOf(course), exam);
  assert.ok(outcome.status === "submitted");
  assert.equal(assessmentScore(outcome.assessment), undefined);
  assert.equal(outcome.assessment.passed, null);
});

test("an optional question left empty is neither wrong nor an attempt", () => {
  const optional = { ...choice("extra"), required: false } as ReaderQuestion;
  const exam = activity({
    type: "assessment",
    questions: [choice("q"), optional],
  });
  const course = courseOf([exam]);
  const state = recordResponse(
    start(course),
    "l",
    exam,
    exam.questions[0]!,
    "a",
  );
  const result = submitAssessment(state, course, lessonOf(course), exam);
  assert.equal(result.state.questions["l:work:extra"], undefined);
});

test("a manual answer stays provisional until the learner reviews it with the rubric", () => {
  const written = essay({ rubric: "r" });
  const exam = activity({
    type: "assessment",
    passing_score: 0.6,
    questions: [choice("q"), written],
  });
  const course = courseOf([exam]);
  const lesson = lessonOf(course);
  let state = recordResponse(start(course), "l", exam, exam.questions[0]!, "a");
  state = recordResponse(state, "l", exam, written, "because");
  state = submitAssessment(state, course, lesson, exam).state;
  let result = state.assessments["l:work"]!;
  assert.deepEqual(
    [result.pendingManual, result.passed, result.score],
    [true, null, 1],
  );
  state = saveReview(state, course, lesson, exam, written, {
    levels: { reason: "none" },
  });
  result = state.assessments["l:work"]!;
  assert.deepEqual(
    [result.pendingManual, result.passed, result.selfReviewed],
    [false, false, true],
  );
  assert.equal(result.score, 1 / 3);
  state = saveReview(state, course, lesson, exam, written, {
    levels: { reason: "full" },
  });
  assert.equal(state.assessments["l:work"]!.score, 1);
  // An unfinished review takes the final score back.
  state = saveReview(state, course, lesson, exam, written, { levels: {} });
  assert.equal(state.assessments["l:work"]!.pendingManual, true);
  assert.equal(state.assessments["l:work"]!.selfReviewed, undefined);
});

test("a review doesn't outlive the answer it was about", async () => {
  const written = essay({ rubric: "r" });
  const exam = activity({ type: "assessment", questions: [written] });
  const course = courseOf([exam]);
  const lesson = lessonOf(course);
  let state = recordResponse(start(course), "l", exam, written, "first");
  state = submitAssessment(state, course, lesson, exam).state;
  state = saveReview(state, course, lesson, exam, written, {
    levels: { reason: "full" },
  });
  state = submitAssessment(state, course, lesson, exam).state;
  assert.equal(state.assessments["l:work"]!.selfReviewed, true);
  await new Promise((resolve) => setTimeout(resolve, 5));
  state = recordResponse(state, "l", exam, written, "second");
  state = submitAssessment(state, course, lesson, exam).state;
  assert.equal(state.assessments["l:work"]!.pendingManual, true);
});

test("a pool can be answered in full although some questions were never given", () => {
  const pool = activity({
    question_pool_size: 1,
    questions: [choice("q1"), choice("q2")],
  });
  const course = courseOf([pool], {
    all: [
      { activity: "work", requirement: "answered" },
      { question: "q2", requirement: "answered" },
    ],
  });
  const state = recordResponse(
    start(course),
    "l",
    pool,
    pool.questions[0]!,
    "b",
  );
  assert.equal(done(course, state), true);
});

test("passed uses minimum_score when the assessment itself has no threshold", () => {
  const exam = activity({ type: "assessment", questions: [choice("q")] });
  const course = courseOf([exam], {
    all: [{ activity: "work", requirement: "passed", minimum_score: 0.7 }],
  });
  const lesson = lessonOf(course);
  const submit = (answer: string) =>
    submitAssessment(
      recordResponse(start(course), "l", exam, exam.questions[0]!, answer),
      course,
      lesson,
      exam,
    ).state;
  assert.equal(done(course, submit("b")), false);
  assert.equal(done(course, submit("a")), true);
});

test("completion rules can name one question", () => {
  const work = activity({ questions: [choice("q1"), choice("q2")] });
  const course = courseOf([work], {
    any: [
      { question: "q1", requirement: "passed" },
      { question: "q2", requirement: "manually_marked_complete" },
    ],
  });
  const lesson = lessonOf(course);
  assert.equal(needsManualMark(lesson.completion, { question: "q2" }), true);
  assert.equal(needsManualMark(lesson.completion, { question: "q1" }), false);
  assert.equal(needsManualMark(lesson.completion, { activity: "work" }), false);
  let state = recordResponse(start(course), "l", work, work.questions[0]!, "b");
  state = checkQuestion(state, "l", work, work.questions[0]!).state;
  assert.equal(done(course, state), false);
  assert.equal(
    done(course, markActivityComplete(state, "l", work, "q2")),
    true,
  );
  state = recordResponse(state, "l", work, work.questions[0]!, "a");
  state = checkQuestion(state, "l", work, work.questions[0]!).state;
  assert.equal(done(course, state), true);
});

test("typing in a manual answer isn't handing it in", () => {
  const work = activity({ evaluation: "manual", questions: [essay()] });
  const course = courseOf([work]);
  const q = work.questions[0]!;
  let state = recordResponse(start(course), "l", work, q, "h");
  assert.equal(done(course, state), false);
  state = checkQuestion(state, "l", work, q).state;
  assert.equal(done(course, state), true);
});

test("a practice with only optional questions is done once it was seen", () => {
  const work = activity({
    questions: [{ ...choice("q"), required: false } as ReaderQuestion],
  });
  const course = courseOf([work]);
  assert.equal(done(course, start(course)), false);
  assert.equal(
    done(course, markActivityViewed(start(course), "l", work)),
    true,
  );
});

test("the evaluation mode is derived the way section 13.1 says", () => {
  assert.equal(activityEvaluation(activity({ type: "notes" })), "ungraded");
  assert.equal(activityEvaluation(activity({ type: "assignment" })), "manual");
  assert.equal(
    activityEvaluation(activity({ questions: [choice("q"), essay()] })),
    "manual",
  );
  assert.equal(
    activityEvaluation(
      activity({
        questions: [choice("q"), essay({ evaluation: "completion" })],
      }),
    ),
    "completion",
  );
  assert.equal(
    activityEvaluation(
      activity({
        questions: [choice("q"), essay({ required: false })],
      }),
    ),
    "automatic",
  );
});

test("a new version keeps the answers that still fit and judges them again", () => {
  const first = activity({
    questions: [choice("same"), choice("rekeyed"), choice("gone")],
  });
  const before = courseOf([first]);
  let state = prepareActivity(start(before), "l", first).state;
  for (const q of first.questions) {
    state = recordResponse(state, "l", first, q, "a");
    state = checkQuestion(state, "l", first, q).state;
  }
  state = toggleBookmark({ ...state, currentLessonId: "l" }, "l:work");
  const second = activity({
    questions: [choice("same"), choice("rekeyed", "b"), choice("new")],
  });
  const after = courseOf([second], undefined, "2.0.0");
  const carried = carryProgress(state, packageId("next"), "other", after);
  assert.equal(carried.packageId, "next");
  assert.equal(carried.packageVersion, "2.0.0");
  assert.equal(
    carried.questions[questionKey("l", "work", "same")]?.correct,
    true,
  );
  assert.equal(
    carried.questions[questionKey("l", "work", "rekeyed")]?.correct,
    false,
  );
  assert.equal(carried.questions[questionKey("l", "work", "gone")], undefined);
  assert.equal(carried.lessons.l, false);
  assert.equal(isBookmarked(carried, "l:work"), true);
  assert.equal(carried.currentLessonId, "l");
  // The order was made for other questions, so it is made again.
  assert.deepEqual(
    prepareActivity(carried, "l", second).questions.map((item) => item.id),
    ["same", "rekeyed", "new"],
  );
  // Content that changed under the same library entry is treated the same way, not thrown away.
  assert.ok(
    compatibleProgress(state, id, "changed", after).questions["l:work:same"],
  );
});

test("an assignment names what is wrong with a submission", () => {
  const work = activity({
    type: "assignment",
    submission: {
      modes: ["file", "url"],
      maximum_files: 1,
      maximum_file_size: 10,
      accepted_media_types: ["image/*", "application/pdf"],
    },
  });
  const file = (size: number, type: string) => ({ name: "a", size, type });
  const problem = (files: ReturnType<typeof file>[], url = "") =>
    submissionProblem(work, { files, url });
  assert.match(problem([])!, /Add your response/);
  assert.match(problem([], "example.com")!, /https/);
  assert.equal(problem([], "https://example.com"), undefined);
  assert.equal(problem([file(5, "image/png")]), undefined);
  assert.match(problem([file(50, "image/png")])!, /larger/);
  assert.match(problem([file(5, "text/plain")])!, /not an accepted/);
  assert.match(
    problem([file(1, "image/png"), file(1, "image/png")])!,
    /most 1/,
  );
});

test("course search finds text and prompts, folds accents and case, and spoils nothing", () => {
  const work = activity({
    title: "Practice",
    content:
      "The **Résumé** of $x^2$ rules.\n\n[link](https://example.com/secret)",
    questions: [
      {
        ...choice("q"),
        prompt: "Differentiate the product",
        explanation: "spoiler",
        hint: "spoiler",
      } as ReaderQuestion,
    ],
  });
  const index = courseSearchIndex(courseOf([work]));
  assert.equal(searchCourse(index, "resume rules")[0]?.activityId, "work");
  assert.equal(searchCourse(index, "RÉSUMÉ")[0]?.match, "Résumé");
  assert.equal(searchCourse(index, "product").length, 1);
  assert.equal(searchCourse(index, "limits")[0]?.activityId, undefined);
  assert.equal(searchCourse(index, "spoiler").length, 0);
  assert.equal(searchCourse(index, "secret").length, 0);
  assert.equal(searchCourse(index, "  ").length, 0);
});
