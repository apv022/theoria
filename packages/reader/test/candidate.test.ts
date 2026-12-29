import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import type { ReaderPackage } from "@theoria/mcf-browser";
import { packageId, type LearnerProgress } from "@theoria/package-model";
import { validatePackage } from "mcf-npm/package";
import {
  activityParts,
  authoredFeedback,
  carryUnchanged,
  checkQuestion,
  courseSearchIndex,
  createProgress,
  earnedPoints,
  evaluateResponse,
  isScored,
  lessonsOf,
  recordResponse,
  responseComplete,
  responseFits,
  submitAssessment,
  toReaderStructure,
  type ReaderStructure,
} from "../src/index";

const open = async (): Promise<ReaderStructure> => {
  const { package: value } = await validatePackage(
    path.resolve(
      import.meta.dirname,
      "../../../fixtures/sources/new-questions-1.2",
    ),
  );
  const activity = (value as Extract<ReaderPackage, { kind: "lesson" }>).lesson
    .activities[0]!;
  // The engine puts the rows of a data file here.
  Object.assign(activity.blocks!.find((block) => block.kind === "figure")!, {
    datasets: {
      run: [
        [0, 0],
        [1, 2],
        [2, 4.1],
        [3, 5.9],
      ],
    },
  });
  return toReaderStructure(value as ReaderPackage)!;
};
const course = await open();
const lesson = lessonsOf(course)[0]!;
const question = (id: string) =>
  lesson.activities
    .flatMap((activity) => activity.questions)
    .find((item) => item.id === id)!;
const start = (of = course): LearnerProgress =>
  createProgress(packageId("p"), "content", of);

test("figures and worked examples stand where the author put them", () => {
  assert.deepEqual(
    activityParts(lesson.activities[0]!).map((part) => part.type),
    [
      "text",
      "figure",
      "steps",
      "question",
      "question",
      "question",
      "question",
      "text",
    ],
  );
});

test("the new question types are judged with their figure", () => {
  const fit = question("fit");
  assert.equal(responseComplete(fit, null), false);
  assert.equal(evaluateResponse(fit, { m: 2, b: 0 }, true).correct, true);
  assert.equal(earnedPoints(fit, { m: 2, b: 3 }), 1);
  assert.deepEqual(authoredFeedback(fit, { m: 2, b: 3 }), [
    "Look at the height.",
  ]);
  assert.equal(responseFits(fit, { m: 99 }), false);

  const derivative = question("derivative");
  assert.equal(evaluateResponse(derivative, "3 + 2x", true).correct, true);
  assert.deepEqual(authoredFeedback(derivative, "2x"), [
    "The derivative of $3x$ is not $0$.",
  ]);
  const unread = evaluateResponse(derivative, "2*(x +", true);
  assert.equal(unread.complete, false);
  assert.ok(unread.feedback[0]);
  assert.equal(responseFits(derivative, "2*(x +"), true);

  const inverse = question("inverse");
  const answer = [
    ["1/2", 0],
    [0, 0.25],
  ];
  assert.equal(evaluateResponse(inverse, answer, true).correct, true);
  assert.equal(
    earnedPoints(inverse, [
      [0.5, 0],
      [0, 1],
    ]),
    3,
  );
  // Half a matrix is kept, but it is no attempt.
  const half = [
    [0.5, null],
    [null, null],
  ];
  assert.equal(responseFits(inverse, half), true);
  assert.equal(responseComplete(inverse, half), false);
  assert.equal(responseFits(inverse, [[1]]), false);

  const table = question("table");
  const row = { slope: 1, height: 0, note: "low" };
  assert.equal(isScored(table), false);
  assert.equal(responseComplete(table, [row]), false);
  assert.equal(responseComplete(table, [row, row]), true);

  const double = question("double");
  assert.equal(responseComplete(double, double.starter), false);
  assert.equal(responseComplete(double, "def double(x): return 2*x"), true);
});

test("a typical error of an older question type gets its feedback", () => {
  const weight = question("weight");
  assert.deepEqual(authoredFeedback(weight, "9.8"), [
    "That is the acceleration.",
  ]);
  assert.deepEqual(authoredFeedback(weight, "9.8 kg"), []);
  assert.deepEqual(authoredFeedback(weight, "19.6"), []);
});

test("an answer that can't be read is not an attempt", () => {
  const activity = lesson.activities[0]!;
  const derivative = question("derivative");
  let state = recordResponse(
    start(),
    lesson.id,
    activity,
    derivative,
    "2*(x +",
  );
  state = checkQuestion(state, lesson.id, activity, derivative).state;
  const saved = state.questions["new-questions:try:derivative"]!;
  assert.equal(saved.attempts, 0);
  assert.equal(saved.checked, false);
  assert.equal(saved.response, "2*(x +");
});

test("an assessment scores figures and formulas", () => {
  const exam = lesson.activities[2]!;
  let state = start();
  for (const [id, response] of [
    ["exam-fit", { m: -1, b: 1 }],
    ["antiderivative", "sin(x) + C"],
  ] as const)
    state = recordResponse(state, lesson.id, exam, question(id), response);
  const { outcome } = submitAssessment(state, course, lesson, exam);
  assert.equal(outcome.status, "submitted");
  if (outcome.status === "submitted") {
    assert.equal(outcome.assessment.score, 1);
    assert.equal(outcome.assessment.passed, true);
  }
});

test("another figure behind the same question leaves its answer behind", async () => {
  const activity = lesson.activities[0]!;
  let state = recordResponse(start(), lesson.id, activity, question("fit"), {
    m: 2,
    b: 0,
  });
  state = recordResponse(
    state,
    lesson.id,
    activity,
    question("derivative"),
    "2x+3",
  );
  const next = await open();
  const block = lessonsOf(next)[0]!.activities[0]!.blocks!.find(
    (item) => item.kind === "figure",
  )!;
  const same = carryUnchanged(state, course, packageId("p"), "new", next);
  assert.deepEqual([same.kept, same.left], [2, 0]);
  if (block.kind === "figure") block.figure.description = "Something else.";
  const { kept, left } = carryUnchanged(
    state,
    course,
    packageId("p"),
    "new",
    next,
  );
  assert.deepEqual([kept, left], [1, 1]);
});

test("search finds the words of figures and steps, and no answers", () => {
  const text = courseSearchIndex(course)
    .map((entry) => entry.text)
    .join(" ");
  for (const words of [
    "Four measured points",
    "Reading the slope",
    "How much does it grow",
    "The best line rises",
  ])
    assert.ok(text.includes(words), words);
  assert.ok(!text.includes("Four divided by two"));
});
