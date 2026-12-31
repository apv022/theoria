"use client";

import {
  WorkerMcfEngine,
  type ReaderPackage,
  type SerializedFile,
} from "@theoria/mcf-browser";
import { IndexedDbLocalStore } from "@theoria/local-store";
import {
  mcfCandidate,
  mcfVersionName,
  mergeProgress,
  packageId as asPackageId,
  type LearnerProgress,
  type LearnerQuestionState,
  type LearnerReview,
  type LibraryEntry,
} from "@theoria/package-model";
import {
  activityEvaluation,
  activityKey,
  activityParts,
  assessmentScore,
  type AssetResolver,
  authoredFeedback,
  checkQuestion,
  compatibleProgress,
  coursePercent,
  createProgress,
  currentReview,
  deliveredQuestions,
  draftAssignment,
  findRubric,
  hasOwnInput,
  isBookmarked,
  isManual,
  lessonFigures,
  lessonsOf,
  markActivityComplete,
  markActivityViewed,
  needsManualMark,
  prepareActivity,
  questionKey,
  type ReaderActivity,
  type ReaderLesson,
  type ReaderQuestion,
  type ReaderSteps,
  type ReaderStructure,
  recordResponse,
  refreshAllCompletion,
  reviewPoints,
  saveReview,
  type StepCheck,
  stepQuestion,
  submitAssessment,
  submitAssignment,
  toggleBookmark,
  toReaderStructure,
} from "@theoria/reader";
import { LessonMap } from "./lesson-map";
import { Button, Status } from "@theoria/ui";
import Image from "next/image";
import Link from "next/link";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import {
  lessonAddress,
  lessonFromAddress,
  openLessonAddress,
} from "../lib/lesson-address";
import { downloadLearnerBackup } from "../lib/learner-backup";
import { createSaver } from "../lib/saver";
import { BookmarkButton, BookmarkList, CourseSearch } from "./course-tools";
import { LessonLinkContext, RichContent } from "./rich-content";
import {
  ReaderHostContext,
  type HandedInFile,
  type ReaderHost,
} from "./reader-host";
import {
  FigureView,
  InteractiveInput,
  LessonFigures,
  loadFigures,
  QuestionFigure,
  StepsView,
} from "./figures";
import { SyncStatus } from "./sync-status";

const store =
  typeof indexedDB === "undefined" ? undefined : new IndexedDbLocalStore();

const mime = (path: string): string => {
  const extension = path.split(".").pop()?.toLowerCase();
  return (
    {
      svg: "image/svg+xml",
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      mp3: "audio/mpeg",
      ogg: "audio/ogg",
      wav: "audio/wav",
      mp4: "video/mp4",
      webm: "video/webm",
      vtt: "text/vtt",
      txt: "text/plain",
      md: "text/markdown",
    }[extension ?? ""] ?? "application/octet-stream"
  );
};

const createAssets = (
  files: readonly SerializedFile[],
): { readonly resolve: AssetResolver; readonly revoke: () => void } => {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const urls = new Map<string, string>();
  return {
    resolve: (path) => {
      const known = urls.get(path);
      if (known) return known;
      const file = byPath.get(path);
      if (!file) return undefined;
      const url = URL.createObjectURL(
        new Blob([file.bytes], { type: mime(path) }),
      );
      urls.set(path, url);
      return url;
    },
    revoke: () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
};

const pointsText = (value: number): string =>
  String(Math.round(value * 100) / 100);

type ReviewHandler = (review: {
  readonly levels?: Readonly<Record<string, string>>;
  readonly points?: number;
  readonly note?: string;
}) => void;

/** A rubric to read before the work, and to judge one's own work by after it was handed in. */
function Rubric({
  rubricId,
  reviewKey,
  points,
  review,
  onReview,
  lesson,
  course,
  resolveAsset,
}: {
  readonly rubricId: string | undefined;
  readonly reviewKey: string;
  /** Points the review is worth when there is no rubric. */
  readonly points?: number;
  readonly review?: LearnerReview | undefined;
  /** Set once there is work to review. */
  readonly onReview?: ReviewHandler | undefined;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
}) {
  const rubric = findRubric(course, lesson, rubricId);
  if (!rubric && !onReview) return null;
  const headingId = `rubric-${reviewKey}`;
  const total = reviewPoints(course, lesson, rubricId, points ?? 0, review);
  const update: ReviewHandler = (patch) =>
    onReview?.({
      ...(review?.levels ? { levels: review.levels } : {}),
      ...(review?.points === undefined ? {} : { points: review.points }),
      ...(review?.note ? { note: review.note } : {}),
      ...patch,
    });
  return (
    <section className="reader-rubric" aria-labelledby={headingId}>
      <h4 id={headingId}>
        {rubric?.title ?? "Review your own answer"}
        {rubric && onReview ? " — review your own work" : ""}
      </h4>
      {rubric?.description ? (
        <RichContent
          source={rubric.description}
          lesson={lesson}
          course={course}
          resolveAsset={resolveAsset}
        />
      ) : null}
      {rubric ? (
        <div className="rubric-scroll">
          <table>
            <thead>
              <tr>
                <th>Criterion</th>
                <th>Levels</th>
              </tr>
            </thead>
            <tbody>
              {rubric.criteria.map((criterion) => {
                const criterionId = `${headingId}-${criterion.id}`;
                return (
                  <tr key={criterion.id}>
                    <th scope="row" id={criterionId}>
                      <RichContent
                        source={criterion.description}
                        lesson={lesson}
                        course={course}
                        resolveAsset={resolveAsset}
                      />
                    </th>
                    <td>
                      <ul
                        {...(onReview
                          ? {
                              role: "radiogroup",
                              "aria-labelledby": criterionId,
                            }
                          : {})}
                      >
                        {criterion.levels.map((level) => {
                          const content = (
                            <>
                              <RichContent
                                source={level.description}
                                lesson={lesson}
                                course={course}
                                resolveAsset={resolveAsset}
                              />
                              <span>{level.points} points</span>
                            </>
                          );
                          const levelId = `${criterionId}-${level.id}`;
                          return onReview ? (
                            <li key={level.id} role="none">
                              <div className="reader-option">
                                <input
                                  id={levelId}
                                  type="radio"
                                  name={criterionId}
                                  checked={
                                    review?.levels?.[criterion.id] === level.id
                                  }
                                  onChange={() =>
                                    update({
                                      levels: {
                                        ...review?.levels,
                                        [criterion.id]: level.id,
                                      },
                                    })
                                  }
                                />
                                <label htmlFor={levelId}>{content}</label>
                              </div>
                            </li>
                          ) : (
                            <li key={level.id}>{content}</li>
                          );
                        })}
                      </ul>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : onReview ? (
        <label className="text-response">
          Points, from 0 to {points}
          <input
            type="number"
            min={0}
            max={points}
            step="any"
            value={review?.points ?? ""}
            onChange={(event) => {
              const value = event.target.valueAsNumber;
              onReview({
                ...(review?.note ? { note: review.note } : {}),
                ...(Number.isFinite(value) ? { points: value } : {}),
              });
            }}
          />
        </label>
      ) : null}
      {onReview ? (
        <>
          <label className="text-response">
            Note to yourself
            <textarea
              rows={2}
              value={review?.note ?? ""}
              onChange={(event) => update({ note: event.target.value })}
            />
          </label>
          <p role="status">
            {total
              ? `Your own review: ${pointsText(total.earned)} of ${pointsText(total.possible)} points.`
              : rubric
                ? "Choose a level for each criterion to review your own work."
                : "Give yourself points to review your own answer."}
          </p>
          <p className="manual-state">
            This is your own judgement. It is never shown as a teacher’s grade.
          </p>
        </>
      ) : (
        <p>Manual review is required; Theoria does not invent a grade.</p>
      )}
    </section>
  );
}

function OrderingControl({
  question,
  value,
  state,
  lesson,
  course,
  resolveAsset,
  onChange,
}: {
  readonly question: ReaderQuestion;
  readonly value: unknown;
  readonly state: LearnerQuestionState | undefined;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
  readonly onChange: (value: unknown) => void;
}) {
  const ids = Array.isArray(value)
    ? (value as string[])
    : (question.items ?? []).map((item) => item.id);
  const items = new Map((question.items ?? []).map((item) => [item.id, item]));
  const list = useRef<HTMLOListElement>(null);
  const moved = useRef<{ readonly index: number; readonly up: boolean }>(
    undefined,
  );
  const [announcement, setAnnouncement] = useState("");
  // The browser drops the focus of a button that is moved in the page.
  useEffect(() => {
    if (!moved.current) return;
    const buttons =
      list.current?.children[
        moved.current.index
      ]?.querySelectorAll<HTMLButtonElement>("button");
    const first = buttons?.[moved.current.up ? 0 : 1];
    (first?.disabled ? buttons?.[moved.current.up ? 1 : 0] : first)?.focus();
    moved.current = undefined;
  });
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    moved.current = { index: target, up: direction < 0 };
    setAnnouncement(`Moved to place ${target + 1} of ${ids.length}.`);
    const next = [...ids];
    const item = next[index]!;
    next[index] = next[target]!;
    next[target] = item;
    onChange(next);
  };
  return (
    <>
      <p className="sr-only" role="status">
        {announcement}
      </p>
      <ol className="ordering-control" aria-label="Items to order" ref={list}>
        {ids.map((id, index) => (
          <li key={id}>
            <div id={`ordering-${question.id}-${id}`}>
              <RichContent
                source={items.get(id)?.text ?? id}
                lesson={lesson}
                course={course}
                resolveAsset={resolveAsset}
              />
              {state?.checked &&
              items.get(id) &&
              "feedback" in items.get(id)! &&
              typeof items.get(id)!.feedback === "string" ? (
                <div className="reader-option-feedback">
                  <RichContent
                    source={String(items.get(id)!.feedback)}
                    lesson={lesson}
                    course={course}
                    resolveAsset={resolveAsset}
                  />
                </div>
              ) : null}
            </div>
            <span className="actions">
              <Button
                className="button-secondary"
                aria-label={`Move item ${index + 1} up`}
                aria-describedby={`ordering-${question.id}-${id}`}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                ↑
              </Button>
              <Button
                className="button-secondary"
                aria-label={`Move item ${index + 1} down`}
                aria-describedby={`ordering-${question.id}-${id}`}
                disabled={index === ids.length - 1}
                onClick={() => move(index, 1)}
              >
                ↓
              </Button>
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

function QuestionControl({
  question,
  state,
  matchingOrder,
  orderingOrder,
  labelId,
  activity,
  lesson,
  course,
  resolveAsset,
  onChange,
}: {
  readonly question: ReaderQuestion;
  readonly activity: ReaderActivity;
  readonly labelId: string;
  readonly state: LearnerQuestionState | undefined;
  readonly matchingOrder: readonly string[] | undefined;
  readonly orderingOrder: readonly string[] | undefined;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
  readonly onChange: (value: unknown) => void;
}) {
  const response = state?.response;
  if (hasOwnInput(question))
    return (
      <InteractiveInput
        question={question}
        activity={activity}
        response={response}
        labelId={labelId}
        lesson={lesson}
        course={course}
        resolveAsset={resolveAsset}
        onChange={onChange}
      />
    );
  if (question.type === "multiple_choice" || question.type === "true_false") {
    const options =
      question.type === "true_false"
        ? [
            { id: "true", text: "True" },
            { id: "false", text: "False" },
          ]
        : (question.options ?? []);
    return options.map((option) => {
      const inputId = `${question.id}-${option.id}`;
      return (
        <div className="reader-option" key={option.id}>
          <input
            id={inputId}
            type="radio"
            name={question.id}
            value={option.id}
            checked={response === option.id}
            onChange={(event) => onChange(event.target.value)}
          />
          <label htmlFor={inputId}>
            <RichContent
              source={option.text}
              lesson={lesson}
              course={course}
              resolveAsset={resolveAsset}
            />
          </label>
          {"feedback" in option &&
          option.feedback &&
          state?.checked &&
          response === option.id ? (
            <div className="reader-option-feedback">
              <RichContent
                source={option.feedback}
                lesson={lesson}
                course={course}
                resolveAsset={resolveAsset}
              />
            </div>
          ) : null}
        </div>
      );
    });
  }
  if (question.type === "multiple_select") {
    const selected = Array.isArray(response) ? (response as string[]) : [];
    return (question.options ?? []).map((option) => {
      const inputId = `${question.id}-${option.id}`;
      return (
        <div className="reader-option" key={option.id}>
          <input
            id={inputId}
            type="checkbox"
            value={option.id}
            checked={selected.includes(option.id)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...selected, option.id]
                  : selected.filter((id) => id !== option.id),
              )
            }
          />
          <label htmlFor={inputId}>
            <RichContent
              source={option.text}
              lesson={lesson}
              course={course}
              resolveAsset={resolveAsset}
            />
          </label>
          {option.feedback && state?.checked && selected.includes(option.id) ? (
            <div className="reader-option-feedback">
              <RichContent
                source={option.feedback}
                lesson={lesson}
                course={course}
                resolveAsset={resolveAsset}
              />
            </div>
          ) : null}
        </div>
      );
    });
  }
  if (question.type === "matching") {
    const value =
      response && typeof response === "object" && !Array.isArray(response)
        ? (response as Record<string, string>)
        : {};
    const responses = new Map(
      (question.responses ?? []).map((item) => [item.id, item]),
    );
    const selected = new Set(Object.values(value).filter(Boolean));
    return (
      <div className="matching-control">
        {(question.premises ?? []).map((premise) => (
          <fieldset className="matching-premise" key={premise.id}>
            <legend>
              <RichContent
                source={premise.text}
                lesson={lesson}
                course={course}
                resolveAsset={resolveAsset}
              />
            </legend>
            <div className="matching-responses">
              {(matchingOrder ?? []).map((id) => (
                <div className="reader-option" key={id}>
                  <input
                    id={`${question.id}-${premise.id}-${id}`}
                    type="radio"
                    name={`${question.id}-${premise.id}`}
                    value={id}
                    checked={value[premise.id] === id}
                    onChange={() =>
                      onChange({
                        // Without reuse a response has one place, so choosing it here moves it.
                        ...(question.reuse_responses
                          ? value
                          : Object.fromEntries(
                              Object.entries(value).filter(
                                ([, used]) => used !== id,
                              ),
                            )),
                        [premise.id]: id,
                      })
                    }
                  />
                  <label htmlFor={`${question.id}-${premise.id}-${id}`}>
                    <RichContent
                      source={responses.get(id)?.text ?? id}
                      lesson={lesson}
                      course={course}
                      resolveAsset={resolveAsset}
                    />
                    {!question.reuse_responses &&
                    selected.has(id) &&
                    value[premise.id] !== id ? (
                      <small className="matching-used">
                        Used for another item. Choosing it here moves it.
                      </small>
                    ) : null}
                  </label>
                  {state?.checked &&
                  value[premise.id] === id &&
                  responses.get(id) &&
                  "feedback" in responses.get(id)! &&
                  typeof responses.get(id)!.feedback === "string" ? (
                    <div className="reader-option-feedback">
                      <RichContent
                        source={String(responses.get(id)!.feedback)}
                        lesson={lesson}
                        course={course}
                        resolveAsset={resolveAsset}
                      />
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    );
  }
  if (question.type === "ordering") {
    return (
      <OrderingControl
        question={question}
        value={response ?? orderingOrder}
        state={state}
        lesson={lesson}
        course={course}
        resolveAsset={resolveAsset}
        onChange={onChange}
      />
    );
  }
  if (question.type === "essay" || question.type === "open_response") {
    return (
      <textarea
        rows={7}
        value={String(response ?? "")}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={labelId}
        aria-label={
          question.type === "essay" ? "Essay response" : "Open response"
        }
      />
    );
  }
  return (
    <label className="text-response text-response-short">
      <span className="sr-only">Response</span>
      <input
        type={question.type === "numeric" ? "number" : "text"}
        step={question.type === "numeric" ? "any" : undefined}
        aria-describedby={labelId}
        autoComplete="off"
        // Scrolling the page must not change a number that was typed.
        onWheel={(event) => event.currentTarget.blur()}
        value={String(response ?? "")}
        onChange={(event) => onChange(event.target.value)}
      />
      {question.unit ? <span>{question.unit}</span> : null}
    </label>
  );
}

function verdictText(
  question: ReaderQuestion,
  state: LearnerQuestionState | undefined,
  assessment: boolean,
): string | undefined {
  if (!state?.checked || state.correct === null) return undefined;
  if (state.correct) return "Correct — nicely done.";
  if (state.earned)
    return `Partly right: ${pointsText(state.earned)} of ${pointsText(question.points)} points.`;
  return assessment ? "Not correct." : "Not quite. Try again.";
}

function QuestionView({
  question,
  number,
  count,
  lesson,
  activity,
  course,
  progress,
  resolveAsset,
  onProgress,
}: {
  readonly question: ReaderQuestion;
  readonly number: number;
  readonly count: number;
  readonly lesson: ReaderLesson;
  readonly activity: ReaderActivity;
  readonly course: ReaderStructure;
  readonly progress: LearnerProgress;
  readonly resolveAsset: AssetResolver;
  readonly onProgress: (state: LearnerProgress) => void;
}) {
  const [message, setMessage] = useState<string>();
  const [hint, setHint] = useState(false);
  const [explained, setExplained] = useState(false);
  const key = questionKey(lesson.id, activity.id, question.id);
  const labelId = `question-${key}`;
  const state = progress.questions[key];
  const assessment = activity.type === "assessment";
  const manual = isManual(question);
  const update = (value: unknown) => {
    setMessage(undefined);
    onProgress(recordResponse(progress, lesson.id, activity, question, value));
  };
  const check = () => {
    const result = checkQuestion(progress, lesson.id, activity, question);
    onProgress(result.state);
    setExplained(false);
    setMessage(result.result.feedback[0]);
  };
  const feedback = message ?? verdictText(question, state, assessment);
  // What the author has to say about this answer: an open condition, or a typical error.
  const advice = useMemo(
    () => (state?.checked ? authoredFeedback(question, state.response) : []),
    [question, state?.checked, state?.response],
  );
  const showExplanation =
    state?.checked && (assessment || state.correct !== false || explained);
  const choices =
    question.type === "multiple_choice" || question.type === "true_false";
  const handedIn = assessment
    ? Boolean(
        progress.assessments[activityKey(lesson.id, activity.id)]?.submitted,
      )
    : Boolean(state?.checked);
  return (
    <section
      className="reader-question"
      aria-labelledby={labelId}
      id={`place-${key}`}
      tabIndex={-1}
    >
      {count > 1 ? (
        <p className="question-number">
          Question {number} of {count}
          {question.required ? "" : " · optional"}
          {question.points === 1
            ? ""
            : question.points === 0
              ? " · no points"
              : ` · ${pointsText(question.points)} points`}
        </p>
      ) : null}
      <div id={labelId}>
        <RichContent
          source={question.prompt}
          lesson={lesson}
          course={course}
          resolveAsset={resolveAsset}
        />
      </div>
      {question.figure && !hasOwnInput(question) ? (
        <QuestionFigure
          question={question}
          activity={activity}
          lesson={lesson}
          course={course}
          resolveAsset={resolveAsset}
        />
      ) : null}
      <div
        className="reader-responses"
        {...(choices
          ? { role: "radiogroup", "aria-labelledby": labelId }
          : question.type === "multiple_select"
            ? { role: "group", "aria-labelledby": labelId }
            : {})}
      >
        <QuestionControl
          question={question}
          activity={activity}
          labelId={labelId}
          state={state}
          matchingOrder={progress.matchingOrders[key]}
          orderingOrder={progress.orderingOrders[key]}
          lesson={lesson}
          course={course}
          resolveAsset={resolveAsset}
          onChange={update}
        />
      </div>
      <div className="question-actions">
        {question.hint ? (
          <Button
            className="button-secondary"
            aria-expanded={hint}
            onClick={() => setHint((value) => !value)}
          >
            {hint ? "Hide hint" : "Show hint"}
          </Button>
        ) : null}
        {!assessment ? (
          <Button onClick={check}>
            {manual || question.evaluation === "ungraded"
              ? "Submit response"
              : question.evaluation === "completion"
                ? "Check completion"
                : "Check answer"}
          </Button>
        ) : null}
        {needsManualMark(lesson.completion, { question: question.id }) ? (
          <Button
            className="button-secondary"
            disabled={progress.manualCompletions[key] === true}
            onClick={() =>
              onProgress(
                markActivityComplete(
                  progress,
                  lesson.id,
                  activity,
                  question.id,
                ),
              )
            }
          >
            {progress.manualCompletions[key]
              ? "Marked complete"
              : "Mark question complete"}
          </Button>
        ) : null}
      </div>
      {hint && question.hint ? (
        <div className="reader-feedback">
          <RichContent
            source={question.hint}
            lesson={lesson}
            course={course}
            resolveAsset={resolveAsset}
          />
        </div>
      ) : null}
      {/* Always in the page: a live region that appears together with its text is often not read out. */}
      <div role="status" className="question-verdict">
        {feedback ? (
          <p
            className="reader-feedback"
            data-verdict={
              message || state?.correct === null
                ? undefined
                : state?.correct
                  ? "right"
                  : state?.earned
                    ? "partly"
                    : "wrong"
            }
          >
            {feedback}
          </p>
        ) : null}
        {advice.map((source, index) => (
          <div className="reader-feedback" key={index}>
            <RichContent
              source={source}
              lesson={lesson}
              course={course}
              resolveAsset={resolveAsset}
            />
          </div>
        ))}
      </div>
      {(question.explanation || question.solution) && state?.checked ? (
        showExplanation ? (
          <div className="reader-explanation">
            {question.solution ? (
              <>
                <p>One solution:</p>
                <pre className="reader-solution" tabIndex={0}>
                  <code>{question.solution}</code>
                </pre>
              </>
            ) : null}
            {question.explanation ? (
              <RichContent
                source={question.explanation}
                lesson={lesson}
                course={course}
                resolveAsset={resolveAsset}
              />
            ) : null}
          </div>
        ) : (
          <Button
            className="button-secondary explanation-button"
            onClick={() => setExplained(true)}
          >
            Show explanation
          </Button>
        )
      ) : null}
      {manual ? (
        <p className="manual-state">
          This response requires manual review. It is saved locally without a
          grade.
        </p>
      ) : null}
      {question.evaluation === "ungraded" ? (
        <p className="manual-state">
          This response is ungraded and saved without correctness evaluation.
        </p>
      ) : null}
      {manual ? (
        <Rubric
          rubricId={question.rubric}
          reviewKey={key}
          points={question.points}
          review={currentReview(progress, key)}
          onReview={
            handedIn && state && question.points + (question.rubric ? 1 : 0) > 0
              ? (review) =>
                  onProgress(
                    saveReview(
                      progress,
                      course,
                      lesson,
                      activity,
                      question,
                      review,
                    ),
                  )
              : undefined
          }
          lesson={lesson}
          course={course}
          resolveAsset={resolveAsset}
        />
      ) : null}
    </section>
  );
}

function AssignmentView({
  activity,
  lessonId,
  progress,
  onProgress,
}: {
  readonly activity: ReaderActivity;
  readonly lessonId: string;
  readonly progress: LearnerProgress;
  readonly onProgress: (state: LearnerProgress) => void;
}) {
  const key = activityKey(lessonId, activity.id);
  const existing = progress.assignmentSubmissions[key];
  const draft = progress.assignmentDrafts?.[key];
  const latest =
    draft && (!existing || draft.updatedAt > existing.submittedAt)
      ? draft
      : existing;
  const text = latest?.text ?? "";
  const url = latest?.url ?? "";
  const host = useContext(ReaderHostContext);
  const [chosen, setFiles] = useState<readonly HandedInFile[]>();
  const files = chosen ?? existing?.files ?? [];
  const [keeping, setKeeping] = useState(false);
  const [message, setMessage] = useState<string>();
  if (!activity.submission) return null;
  const { submission } = activity;
  const choose = (list: readonly File[]) => {
    setMessage(undefined);
    if (!host.keepFile) {
      setFiles(
        list.map(({ name, size, type }) => ({
          name,
          size,
          type,
        })),
      );
      return;
    }
    setKeeping(true);
    Promise.all(list.map(host.keepFile))
      .then(setFiles, (reason: unknown) =>
        setMessage(
          reason instanceof Error
            ? reason.message
            : "The files could not be stored.",
        ),
      )
      .finally(() => setKeeping(false));
  };
  const write = (patch: { text?: string; url?: string }) => {
    setMessage(undefined);
    onProgress(
      draftAssignment(progress, lessonId, activity, { text, url, ...patch }),
    );
  };
  return (
    <section className="assignment-ui">
      <h4>Submission requirements</h4>
      <dl>
        <dt>Modes</dt>
        <dd>{submission.modes.join(", ")}</dd>
        <dt>Evaluation</dt>
        <dd>{activityEvaluation(activity)}</dd>
        {submission.modes.includes("file") &&
        (submission.minimum_files || submission.maximum_files) ? (
          <>
            <dt>Files</dt>
            <dd>
              {submission.minimum_files ?? 0} to{" "}
              {submission.maximum_files ?? "any number"}
            </dd>
          </>
        ) : null}
        {submission.accepted_media_types?.length ? (
          <>
            <dt>File types</dt>
            <dd>{submission.accepted_media_types.join(", ")}</dd>
          </>
        ) : null}
      </dl>
      {submission.modes.includes("text") ? (
        <label>
          Text response
          <textarea
            rows={6}
            value={text}
            onChange={(event) => write({ text: event.target.value })}
          />
        </label>
      ) : null}
      {submission.modes.includes("url") ? (
        <label>
          URL response
          <input
            type="url"
            value={url}
            onChange={(event) => write({ url: event.target.value })}
          />
        </label>
      ) : null}
      {submission.modes.includes("file") ? (
        <>
          <label>
            {host.keepFile ? "Files" : "Files (only their names are kept)"}
            <input
              type="file"
              multiple={submission.maximum_files !== 1}
              accept={
                host.anyFile
                  ? undefined
                  : submission.accepted_media_types?.join(",")
              }
              onChange={(event) => choose([...(event.target.files ?? [])])}
            />
          </label>
          {files.length ? (
            <p>
              Files:{" "}
              {files.map((file, index) => (
                <span key={`${index} ${file.name}`}>
                  {index ? ", " : ""}
                  {host.fileHref && !chosen ? (
                    <a href={host.fileHref(key, index)} download={file.name}>
                      {file.name}
                    </a>
                  ) : (
                    file.name
                  )}
                </span>
              ))}
            </p>
          ) : null}
        </>
      ) : null}
      <Button
        disabled={keeping}
        onClick={() => {
          const result = submitAssignment(progress, lessonId, activity, {
            text,
            url,
            files,
          });
          onProgress(result.state);
          if (result.complete) setFiles(undefined);
          setMessage(result.message);
        }}
      >
        {existing ? "Submit again" : "Submit locally"}
      </Button>
      <p role="status">
        {message ??
          (existing
            ? `Submitted locally on ${new Date(existing.submittedAt).toLocaleString()}.${latest === draft ? " You changed it after that." : ""}`
            : "")}
      </p>
      <p className="assignment-note">
        {host.keepFile
          ? "What you hand in stays in your own library. Nobody else gets it."
          : `Your work stays in this browser${
              submission.modes.includes("file")
                ? ", with the names of the files and not the files themselves"
                : ""
            }. Nothing is sent to a teacher.`}
      </p>
    </section>
  );
}

function assessmentText(
  assessment: LearnerProgress["assessments"][string],
): string {
  const score = assessmentScore(assessment);
  const attempt =
    assessment.attempts > 1 ? ` Attempt ${assessment.attempts}.` : "";
  if (score === undefined)
    return `Submitted.${assessment.pendingManual ? " Manual review pending." : " There were no points to score."}${attempt}`;
  const percent = `${Math.round(score * 100)}%`;
  if (assessment.pendingManual)
    return `Provisional automatic score: ${percent}. Manual review pending.${attempt}`;
  const outcome =
    assessment.passed === null
      ? "Submission complete."
      : assessment.passed
        ? "Passed."
        : "Not passed. Retry when ready.";
  return `${assessment.selfReviewed ? "Score with your own review" : "Submitted score"}: ${percent}. ${outcome}${attempt}`;
}

const activityNames = {
  notes: "Notes",
  practice: "Practice",
  assessment: "Assessment",
  assignment: "Assignment",
} as const;

function activityLabel(activity: ReaderActivity): string {
  const evaluation = activityEvaluation(activity);
  return [
    activityNames[activity.type],
    ...(activity.type === "notes" || evaluation === "automatic"
      ? []
      : [
          evaluation === "manual"
            ? "manual review"
            : evaluation === "completion"
              ? "checked for completion"
              : "ungraded",
        ]),
    ...(activity.passing_score === undefined
      ? []
      : [`pass at ${pointsText(activity.passing_score * 100)}%`]),
  ].join(" · ");
}

/**
 * The question of a step. It is answered like any other, but only here: it belongs to no activity,
 * counts for nothing, and is not stored.
 */
function StepCheckView({
  steps,
  check,
  lesson,
  course,
  resolveAsset,
}: {
  readonly steps: ReaderSteps;
  readonly check: StepCheck;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
}) {
  const activity = useMemo<ReaderActivity>(
    () => ({
      id: steps.id,
      type: "practice",
      content: "",
      questions: [stepQuestion(lesson, check)],
    }),
    [check, lesson, steps.id],
  );
  const [progress, setProgress] = useState(
    () =>
      prepareActivity(
        createProgress(asPackageId(`step:${steps.id}`), course.id, course),
        lesson.id,
        activity,
      ).state,
  );
  return (
    <QuestionView
      question={activity.questions[0]!}
      number={1}
      count={1}
      lesson={lesson}
      activity={activity}
      course={course}
      progress={progress}
      resolveAsset={resolveAsset}
      onProgress={setProgress}
    />
  );
}

function StepsPart({
  steps,
  lesson,
  course,
  resolveAsset,
}: {
  readonly steps: ReaderSteps;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
}) {
  return (
    <StepsView
      steps={steps}
      lesson={lesson}
      course={course}
      resolveAsset={resolveAsset}
      renderCheck={(check) => (
        <StepCheckView
          steps={steps}
          check={check}
          lesson={lesson}
          course={course}
          resolveAsset={resolveAsset}
        />
      )}
    />
  );
}

function ActivityView({
  activity,
  lesson,
  course,
  progress,
  resolveAsset,
  onProgress,
}: {
  readonly activity: ReaderActivity;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly progress: LearnerProgress;
  readonly resolveAsset: AssetResolver;
  readonly onProgress: (state: LearnerProgress) => void;
}) {
  const [missing, setMissing] = useState<readonly string[]>([]);
  const key = activityKey(lesson.id, activity.id);
  const questionOrder = progress.questionOrders[key];
  const parts = useMemo(
    () =>
      activityParts(
        activity,
        deliveredQuestions(
          { ...progress, questionOrders: { [key]: questionOrder ?? [] } },
          lesson.id,
          activity,
        ),
      ),
    // Only the order matters here; progress changes with every keystroke.
    [activity, key, lesson.id, questionOrder],
  );
  const numbers = new Map(
    parts
      .flatMap((part) => (part.type === "question" ? [part.question.id] : []))
      .map((id, index) => [id, index + 1]),
  );
  const complete = progress.activities[key] ?? false;
  const prior = progress.assessments[key];
  const title = activity.title ?? activityNames[activity.type];
  const submit = () => {
    const result = submitAssessment(progress, course, lesson, activity);
    onProgress(result.state);
    if (result.outcome.status === "submitted") {
      setMissing([]);
      return;
    }
    setMissing(result.outcome.missing);
    const first = [...result.outcome.missing].sort(
      (a, b) => (numbers.get(a) ?? 0) - (numbers.get(b) ?? 0),
    )[0]!;
    document
      .getElementById(`place-${questionKey(lesson.id, activity.id, first)}`)
      ?.focus();
  };
  const open = missing.map((id) => numbers.get(id) ?? 0).sort((a, b) => a - b);
  return (
    <section
      className={`reader-activity${complete ? " complete" : ""}`}
      aria-labelledby={`activity-${lesson.id}-${activity.id}`}
      id={`place-${key}`}
      tabIndex={-1}
    >
      <div className="activity-heading">
        <div>
          <p>{activityLabel(activity)}</p>
          <h2 id={`activity-${lesson.id}-${activity.id}`}>{title}</h2>
        </div>
        <div className="activity-tools">
          {complete ? <Status tone="positive">Complete</Status> : null}
          <BookmarkButton
            marked={isBookmarked(progress, key)}
            label={title}
            onToggle={() => onProgress(toggleBookmark(progress, key))}
          />
        </div>
      </div>
      {parts.map((part, index) =>
        part.type === "question" ? (
          <QuestionView
            key={part.question.id}
            question={part.question}
            number={numbers.get(part.question.id)!}
            count={numbers.size}
            lesson={lesson}
            activity={activity}
            course={course}
            progress={progress}
            resolveAsset={resolveAsset}
            onProgress={onProgress}
          />
        ) : part.type === "text" ? (
          <RichContent
            key={`text-${index}`}
            source={part.source}
            lesson={lesson}
            course={course}
            resolveAsset={resolveAsset}
          />
        ) : part.type === "figure" ? (
          <FigureView
            key={`figure-${part.figure.figure.id}`}
            figure={part.figure}
            lesson={lesson}
            course={course}
            resolveAsset={resolveAsset}
          />
        ) : part.type === "steps" ? (
          <StepsPart
            key={`steps-${part.steps.id}`}
            steps={part.steps}
            lesson={lesson}
            course={course}
            resolveAsset={resolveAsset}
          />
        ) : (
          <p className="offline-limit" key={`missing-${index}`}>
            A question belongs here from the question bank{" "}
            <code>{part.bank}</code>, which is not part of this package. Theoria
            can’t show it yet.
          </p>
        ),
      )}
      {activity.type === "notes" ? (
        <Button
          disabled={complete}
          onClick={() =>
            onProgress(markActivityComplete(progress, lesson.id, activity))
          }
        >
          {complete ? "Notes completed" : "Mark notes complete"}
        </Button>
      ) : activityEvaluation(activity) === "ungraded" ||
        needsManualMark(lesson.completion, { activity: activity.id }) ? (
        <Button
          className="button-secondary"
          disabled={progress.manualCompletions[key] === true}
          onClick={() =>
            onProgress(markActivityComplete(progress, lesson.id, activity))
          }
        >
          {progress.manualCompletions[key]
            ? "Marked complete"
            : "Mark activity complete"}
        </Button>
      ) : null}
      {activity.type === "assessment" ? (
        <>
          <Button onClick={submit}>
            {prior ? "Submit again" : "Submit assessment"}
          </Button>
          <div role="status">
            {open.length ? (
              <p className="assessment-result">
                {`Still to answer: question ${open.join(", ")}.`}
              </p>
            ) : prior ? (
              <p className="assessment-result">{assessmentText(prior)}</p>
            ) : null}
          </div>
        </>
      ) : null}
      {activity.type === "assignment" ? (
        <>
          <AssignmentView
            activity={activity}
            lessonId={lesson.id}
            progress={progress}
            onProgress={onProgress}
          />
          <Rubric
            rubricId={activity.rubric}
            reviewKey={key}
            review={currentReview(progress, key)}
            onReview={
              activity.rubric && progress.assignmentSubmissions[key]
                ? (review) =>
                    onProgress(
                      saveReview(
                        progress,
                        course,
                        lesson,
                        activity,
                        undefined,
                        review,
                      ),
                    )
                : undefined
            }
            lesson={lesson}
            course={course}
            resolveAsset={resolveAsset}
          />
        </>
      ) : null}
    </section>
  );
}

type ReaderStatus =
  | { readonly state: "loading" }
  | { readonly state: "error"; readonly message: string }
  | {
      readonly state: "ready";
      readonly entry: LibraryEntry;
      readonly course: ReaderStructure;
      readonly progress: LearnerProgress;
      readonly resolveAsset: AssetResolver;
    };

const prepareCourse = (
  course: ReaderStructure,
  progress: LearnerProgress,
): LearnerProgress => {
  for (const lesson of lessonsOf(course))
    for (const activity of lesson.activities)
      progress = prepareActivity(progress, lesson.id, activity).state;
  return progress;
};

export function CompilerReaderPreview({
  readerPackage,
  sourceFiles,
  sourceChecksum,
}: {
  readonly readerPackage: ReaderPackage;
  readonly sourceFiles: readonly SerializedFile[];
  readonly sourceChecksum: string;
}) {
  const course = useMemo(
    () => toReaderStructure(readerPackage),
    [readerPackage],
  );
  const assets = useMemo(() => createAssets(sourceFiles), [sourceFiles]);
  const [progress, setProgress] = useState<LearnerProgress | undefined>();
  const [lessonId, setLessonId] = useState<string>();

  useEffect(() => () => assets.revoke(), [assets]);
  useEffect(() => {
    if (!course) return;
    setProgress(
      prepareCourse(
        course,
        compatibleProgress(
          undefined,
          asPackageId(`compiler-preview:${course.id}:${course.version}`),
          sourceChecksum,
          course,
        ),
      ),
    );
    setLessonId(lessonsOf(course)[0]?.id);
  }, [course, sourceChecksum]);

  if (!course)
    return (
      <div className="reader-error" role="alert">
        <h2>Preview unavailable</h2>
        <p>This package cannot be rendered as a learner course.</p>
      </div>
    );
  if (!progress || !lessonId)
    return (
      <div className="reader-loading" aria-busy="true">
        <h2>Preparing Reader preview…</h2>
      </div>
    );
  return (
    <ReaderCoursePresentation
      course={course}
      progress={progress}
      resolveAsset={assets.resolve}
      currentLessonId={lessonId}
      mode="preview"
      onProgress={(next) => setProgress(refreshAllCompletion(course, next))}
      onLessonChange={setLessonId}
    />
  );
}

/** One part of a lesson as the reader shows it, to try out while it is being written. */
export function LessonPartPreview({
  readerPackage,
  lessonId,
  part,
  sourceFiles,
}: {
  readonly readerPackage: ReaderPackage;
  readonly lessonId: string;
  readonly part:
    | { readonly kind: "figure" | "steps"; readonly id: string }
    | {
        readonly kind: "question";
        readonly activityId: string;
        readonly id: string;
      };
  readonly sourceFiles: readonly SerializedFile[];
}) {
  const course = useMemo(
    () => toReaderStructure(readerPackage),
    [readerPackage],
  );
  const assets = useMemo(() => createAssets(sourceFiles), [sourceFiles]);
  useEffect(() => () => assets.revoke(), [assets]);
  const lesson = course && lessonsOf(course).find(({ id }) => id === lessonId);
  if (!course || !lesson) return null;
  const place = { lesson, course, resolveAsset: assets.resolve };
  const blocks = lesson.activities.flatMap((activity) => activity.blocks ?? []);
  if (part.kind === "question") {
    const activity = lesson.activities.find(({ id }) => id === part.activityId);
    const question = activity?.questions.find(({ id }) => id === part.id);
    return activity && question ? (
      <LessonFigures key={JSON.stringify(question)} lesson={lesson}>
        <QuestionTryout activity={activity} question={question} {...place} />
      </LessonFigures>
    ) : null;
  }
  const steps = blocks.find(
    (block) => block.kind === "steps" && block.steps.id === part.id,
  );
  // The figures that the steps set stand below them, as they may in the lesson.
  const shown = new Set(
    steps?.kind === "steps"
      ? steps.steps.steps.flatMap((step) =>
          step.figure ? [step.figure.id] : [],
        )
      : part.kind === "figure"
        ? [part.id]
        : [],
  );
  return (
    <LessonFigures lesson={lesson}>
      {steps?.kind === "steps" ? (
        <StepsPart key={JSON.stringify(steps)} steps={steps.steps} {...place} />
      ) : null}
      {[...shown].map((id) => {
        const figure = lessonFigures(lesson).get(id);
        return figure ? (
          <FigureView key={id} figure={figure} {...place} />
        ) : null;
      })}
    </LessonFigures>
  );
}

/** A question on its own, with a progress that nobody keeps. */
function QuestionTryout({
  question,
  activity,
  lesson,
  course,
  resolveAsset,
}: {
  readonly question: ReaderQuestion;
  readonly activity: ReaderActivity;
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
}) {
  // Practice, so that the answer can be checked at once.
  const alone = useMemo<ReaderActivity>(
    () => ({ ...activity, type: "practice", blocks: [] }),
    [activity],
  );
  const [progress, setProgress] = useState(
    () =>
      prepareActivity(
        createProgress(asPackageId("studio"), course.id, course),
        lesson.id,
        alone,
      ).state,
  );
  return (
    <QuestionView
      question={question}
      number={1}
      count={1}
      lesson={lesson}
      activity={alone}
      course={course}
      progress={progress}
      resolveAsset={resolveAsset}
      onProgress={setProgress}
    />
  );
}

function useStudyMode(): readonly [boolean, (on: boolean) => void] {
  const [study, setStudy] = useState(false);
  const change = useCallback((on: boolean) => {
    setStudy(on);
    // Full screen is a bonus: without it the page still shows only the lesson.
    if (on)
      void document.documentElement
        .requestFullscreen?.()
        .catch(() => undefined);
    else if (document.fullscreenElement)
      void document.exitFullscreen().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!study) return;
    document.documentElement.dataset.studyMode = "true";
    const escape = (event: KeyboardEvent) => {
      // Inside a figure or a code editor the key closes something there.
      if (
        event.key === "Escape" &&
        !(event.target as Element).closest?.(".mcf-ui")
      )
        change(false);
    };
    const screen = () => {
      if (!document.fullscreenElement) setStudy(false);
    };
    addEventListener("keydown", escape);
    document.addEventListener("fullscreenchange", screen);
    return () => {
      delete document.documentElement.dataset.studyMode;
      removeEventListener("keydown", escape);
      document.removeEventListener("fullscreenchange", screen);
    };
  }, [change, study]);
  return [study, change];
}

export function ReaderCoursePresentation({
  course,
  progress,
  resolveAsset,
  currentLessonId,
  mode,
  onProgress,
  onLessonChange,
}: {
  readonly course: ReaderStructure;
  readonly progress: LearnerProgress;
  readonly resolveAsset: AssetResolver;
  readonly currentLessonId: string;
  readonly mode: "reader" | "preview";
  readonly onProgress: (next: LearnerProgress) => void;
  readonly onLessonChange: (lessonId: string) => void;
}) {
  const host = useContext(ReaderHostContext);
  const exit: NonNullable<ReaderHost["exit"]> = host.exit ?? {
    href: "/library",
    label: "Exit reader",
  };
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [study, setStudy] = useStudyMode();
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const lessons = useMemo(() => lessonsOf(course), [course]);
  const current =
    lessons.find((lesson) => lesson.id === currentLessonId) ?? lessons[0]!;
  const index = lessons.indexOf(current);
  const percentage = coursePercent(course, progress);
  // Where to go once the lesson is on the page. Undefined while nobody asked to go anywhere.
  const [destination, setDestination] = useState<{
    readonly lessonId: string;
    readonly activityId?: string | undefined;
  }>();

  useEffect(() => {
    let next = progress;
    for (const activity of current.activities)
      next = markActivityViewed(next, current.id, activity);
    if (next !== progress) onProgress(next);
  }, [current, onProgress, progress]);

  // Kept from the start, so that a later lesson has its figures without a network too.
  useEffect(() => {
    if (course.mcf === mcfCandidate) void loadFigures().catch(() => undefined);
  }, [course.mcf]);

  // The outline of a long course opens at the current lesson.
  useEffect(() => {
    const nav = root.current?.querySelector<HTMLElement>(".reader-course-nav");
    const link = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !link || nav.scrollHeight <= nav.clientHeight) return;
    const place = link.getBoundingClientRect();
    const box = nav.getBoundingClientRect();
    if (place.top < box.top || place.bottom > box.bottom)
      nav.scrollTop += place.top - box.top - box.height / 3;
  }, [current.id]);

  const open = useCallback(
    (lessonId: string, activityId?: string) => {
      setOutlineOpen(false);
      setDestination({ lessonId, activityId });
      if (lessonId !== current.id) onLessonChange(lessonId);
    },
    [current.id, onLessonChange],
  );

  useEffect(() => {
    if (!destination || destination.lessonId !== current.id) return;
    const activity =
      destination.activityId &&
      document.getElementById(
        `place-${activityKey(current.id, destination.activityId)}`,
      );
    const target = activity || heading.current;
    if (!activity) {
      if (mode === "reader") scrollTo({ top: 0, behavior: "instant" });
      else target?.scrollIntoView({ block: "start", behavior: "instant" });
      target?.focus({ preventScroll: true });
    } else activity.focus();
    setDestination(undefined);
  }, [current.id, destination, mode]);

  /** Lets the browser handle "open in a new tab" and handles a plain click here. */
  const followLesson = (event: MouseEvent, lessonId: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    open(lessonId);
  };

  const lessonLink = (lesson: ReaderLesson) => {
    const content = (
      <>
        <span aria-hidden="true">
          {progress.lessons[lesson.id]
            ? "✓"
            : lesson.id === current.id
              ? "→"
              : "·"}
        </span>
        {lesson.title}
        {progress.lessons[lesson.id] ? (
          <span className="sr-only"> (complete)</span>
        ) : null}
      </>
    );
    const shared = {
      "aria-current": lesson.id === current.id ? ("page" as const) : undefined,
      className: progress.lessons[lesson.id] ? "complete" : "",
    };
    return mode === "reader" ? (
      <a
        key={lesson.id}
        {...shared}
        href={lessonAddress(progress.packageId, lesson.id)}
        onClick={(event) => followLesson(event, lesson.id)}
      >
        {content}
      </a>
    ) : (
      <button
        key={lesson.id}
        {...shared}
        type="button"
        onClick={() => open(lesson.id)}
      >
        {content}
      </button>
    );
  };

  const lessonAction = (
    lesson: ReaderLesson,
    direction: "previous" | "next",
  ) => {
    const className = direction === "previous" ? "button-secondary" : "";
    const content = (
      <>
        {direction === "previous" ? "← " : ""}
        {lesson.title}
        {direction === "next" ? " →" : ""}
      </>
    );
    return mode === "reader" ? (
      <a
        className={`button ${className}`.trim()}
        href={lessonAddress(progress.packageId, lesson.id)}
        rel={direction === "previous" ? "prev" : "next"}
        onClick={(event) => followLesson(event, lesson.id)}
      >
        {content}
      </a>
    ) : (
      <Button className={className} onClick={() => open(lesson.id)}>
        {content}
      </Button>
    );
  };

  return (
    <LessonLinkContext.Provider value={open}>
      <div className="active-reader" data-reader-context={mode} ref={root}>
        <aside className="reader-course-nav">
          <div className="reader-package-title">
            <p>
              {course.kind} · MCF {mcfVersionName(course.mcf)}
            </p>
            <h1>{course.title}</h1>
            <progress
              className="reader-progress-bar"
              max={100}
              value={percentage}
              aria-label="Course progress"
            />
            <div className="reader-package-status">
              <strong>{percentage}% complete</strong>
              {mode === "reader" ? (
                <>
                  <SyncStatus
                    category="progress"
                    stableId={progress.packageId}
                  />
                  <Link
                    className="reader-exit-link"
                    href={exit.href}
                    aria-label={exit.name}
                  >
                    {exit.label}
                  </Link>
                </>
              ) : null}
            </div>
          </div>
          <button
            className="reader-outline-toggle"
            type="button"
            aria-expanded={outlineOpen}
            aria-controls="reader-package-contents"
            onClick={() => setOutlineOpen((value) => !value)}
          >
            Course outline
            <span aria-hidden="true">{outlineOpen ? "−" : "+"}</span>
          </button>
          <div
            id="reader-package-contents"
            className={`reader-outline-nav${outlineOpen ? " open" : ""}`}
          >
            <CourseSearch course={course} onOpen={open} />
            <BookmarkList course={course} progress={progress} onOpen={open} />
            <nav aria-label="Package contents">
              {course.chapters.map((chapter) => (
                <section key={chapter.id}>
                  <h2>{chapter.title}</h2>
                  {chapter.lessons.map(lessonLink)}
                </section>
              ))}
            </nav>
          </div>
        </aside>
        <article className="reader-lesson" id="lesson">
          <header>
            <div className="lesson-tools">
              <p className="chapter-label">
                Lesson {index + 1} of {lessons.length}
              </p>
              <BookmarkButton
                marked={isBookmarked(progress, current.id)}
                label={current.title}
                onToggle={() =>
                  onProgress(toggleBookmark(progress, current.id))
                }
              />
              <button
                type="button"
                className="study-button"
                aria-pressed={study}
                onClick={() => setStudy(!study)}
              >
                {study ? "Leave study mode" : "Study mode"}
              </button>
              {host.tools}
            </div>
            <h1 ref={heading} tabIndex={-1}>
              {current.title}
            </h1>
            {current.description ? <p>{current.description}</p> : null}
            {progress.lessons[current.id] ? (
              <Status tone="positive">Lesson complete</Status>
            ) : null}
          </header>
          <LessonMap
            key={current.id}
            lesson={current}
            progress={progress}
            jump={open}
          />
          <LessonFigures key={current.id} lesson={current}>
            {current.activities.map((activity) => (
              <ActivityView
                key={`${current.id}:${activity.id}`}
                activity={activity}
                lesson={current}
                course={course}
                progress={progress}
                resolveAsset={resolveAsset}
                onProgress={onProgress}
              />
            ))}
          </LessonFigures>
          {host.afterLesson?.(current)}
          <nav className="reader-lesson-nav" aria-label="Lesson navigation">
            {lessons[index - 1] ? (
              lessonAction(lessons[index - 1]!, "previous")
            ) : (
              <span />
            )}
            {lessons[index + 1] ? (
              lessonAction(lessons[index + 1]!, "next")
            ) : mode === "reader" ? (
              <Link className="button" href={exit.href}>
                Return to library
              </Link>
            ) : (
              <span className="preview-complete">End of preview</span>
            )}
          </nav>
        </article>
      </div>
    </LessonLinkContext.Provider>
  );
}

export function ReaderLoading() {
  return (
    <div className="reader-loading" aria-busy="true">
      <Image src="/theoria-mark.svg" width={64} height={64} alt="" />
      <h1>Opening your local package…</h1>
    </div>
  );
}

class ReaderProblem extends Error {}

/** Both copies are from this browser, so a restart that only one of them knows of drops nothing. */
const mergeTabs = (
  shown: LearnerProgress,
  stored: LearnerProgress,
): LearnerProgress => {
  const resetGeneration = Math.max(
    shown.resetGeneration ?? 0,
    stored.resetGeneration ?? 0,
  );
  return mergeProgress(
    { ...shown, resetGeneration },
    { ...stored, resetGeneration },
  );
};

const sameRecord = (
  left: LearnerProgress | undefined,
  right: LearnerProgress | undefined,
): boolean =>
  left?.revision === right?.revision && left?.updatedAt === right?.updatedAt;

export function ReaderExperience({
  packageId,
  lessonId,
  mode = "reader",
}: {
  readonly packageId: string;
  readonly lessonId?: string;
  readonly mode?: "reader" | "preview";
}) {
  const [status, setStatus] = useState<ReaderStatus>({ state: "loading" });
  const [currentLessonId, setCurrentLessonId] = useState<string>();
  const [unsaved, setUnsaved] = useState<string>();
  const initialLesson = useRef(lessonId);
  // The stored record as this page last read or wrote it, and what another tab or a sync wrote since.
  const known = useRef<LearnerProgress>(undefined);
  const foreign = useRef<LearnerProgress>(undefined);
  const saver = useMemo(
    () =>
      createSaver<LearnerProgress>(
        async (value) => {
          if (!store) throw new Error("Storage is unavailable.");
          let merged = false;
          known.current = await store.progress.update(
            value.packageId,
            (stored) => {
              if (
                stored &&
                stored.contentId === value.contentId &&
                !sameRecord(stored, known.current)
              ) {
                foreign.current = stored;
                merged = true;
              }
              return foreign.current
                ? mergeTabs(value, foreign.current)
                : value;
            },
          );
          if (!merged) return;
          const stored = known.current;
          setStatus((now) =>
            now.state === "ready"
              ? {
                  ...now,
                  progress: refreshAllCompletion(
                    now.course,
                    mergeTabs(now.progress, stored),
                  ),
                }
              : now,
          );
        },
        (problem) =>
          setUnsaved(
            problem === undefined
              ? undefined
              : problem instanceof DOMException &&
                  problem.name === "QuotaExceededError"
                ? "This browser has no space left for this site."
                : "This browser refused to store them.",
          ),
      ),
    [],
  );

  useEffect(() => {
    let active = true;
    let revoke = () => {};
    const engine = new WorkerMcfEngine();
    setStatus({ state: "loading" });
    const load = async () => {
      if (!store)
        throw new ReaderProblem(
          "IndexedDB is unavailable or blocked in this browser.",
        );
      const id = asPackageId(packageId);
      const entry = await store.library.get(id);
      if (!entry)
        throw new ReaderProblem("This package is not in the local library.");
      const [source, worker] = await Promise.all([
        store.resolveLibrarySource(entry),
        engine.initialize(),
      ]);
      if (worker.status !== "ready")
        throw new ReaderProblem(
          worker.status === "unsupported"
            ? worker.reason
            : worker.status === "fatal"
              ? worker.message
              : "The reader worker could not start.",
        );
      const result = await engine.execute({
        type: "request",
        requestId: crypto.randomUUID(),
        operation: "inspect",
        input: {
          type: "archive",
          name: `${entry.packageId}.mcf.zip`,
          bytes: await source.archive.arrayBuffer(),
        },
      });
      if (!active) return;
      if (result.status !== "ok")
        throw new ReaderProblem(
          result.status === "error"
            ? result.diagnostics.map((item) => item.message).join(" ")
            : result.status === "unsupported"
              ? result.reason
              : "Opening the package was cancelled.",
        );
      // The whole course is in memory now; the worker's copy can go.
      engine.dispose();
      const course = toReaderStructure(result.readerPackage);
      if (!course)
        throw new ReaderProblem(
          `${result.readerPackage.kind} packages are not learner-renderable.`,
        );
      const assets = createAssets(result.sourceFiles);
      revoke = assets.revoke;
      const stored = await store.progress.get(id);
      known.current = stored;
      foreign.current = undefined;
      const saved = prepareCourse(
        course,
        compatibleProgress(stored, id, result.summary.sourceChecksum, course),
      );
      const available = lessonsOf(course);
      const has = (wanted: string | undefined) =>
        available.find((lesson) => lesson.id === wanted)?.id;
      const requested =
        has(initialLesson.current) ??
        has(saved.currentLessonId) ??
        available[0]?.id;
      if (!requested)
        throw new ReaderProblem("This package contains no readable lessons.");
      const openedAt = new Date().toISOString();
      const progress = refreshAllCompletion(course, {
        ...saved,
        currentLessonId: requested,
        lastOpenedAt: openedAt,
      });
      if (!active) return;
      setCurrentLessonId(requested);
      setStatus({
        state: "ready",
        entry,
        course,
        progress,
        resolveAsset: assets.resolve,
      });
      if (mode !== "reader") return;
      // A full disk must not keep a course from opening.
      saver.save(progress);
      store.library
        .put({ ...entry, lastOpenedAt: openedAt })
        .catch(() => undefined);
      if (initialLesson.current !== requested)
        openLessonAddress(lessonAddress(packageId, requested), true);
    };
    void load().catch((reason: unknown) => {
      if (active)
        setStatus({
          state: "error",
          message:
            reason instanceof ReaderProblem
              ? reason.message
              : `Reader data could not be opened${reason instanceof Error ? `: ${reason.message}` : "."}`,
        });
    });
    return () => {
      active = false;
      revoke();
      engine.dispose();
    };
  }, [mode, packageId, saver]);

  const course = status.state === "ready" ? status.course : undefined;

  const commit = useCallback(
    (next: LearnerProgress) => {
      if (!course) return;
      const complete = refreshAllCompletion(course, next);
      setStatus((value) =>
        value.state === "ready" ? { ...value, progress: complete } : value,
      );
      if (mode === "reader") saver.save(complete);
    },
    [course, mode, saver],
  );

  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [unsaved]);

  // Another tab, or another device through sync, can store newer answers while this page is open.
  const latest = useRef<LearnerProgress>(undefined);
  useEffect(() => {
    latest.current = status.state === "ready" ? status.progress : undefined;
  }, [status]);
  useEffect(() => {
    if (!course || mode !== "reader" || !store) return;
    const refresh = async () => {
      if (document.visibilityState !== "visible" || !saver.settled) return;
      const id = asPackageId(packageId);
      const stored = await store.progress.get(id);
      const shown = latest.current;
      if (!shown || !saver.settled || sameRecord(stored, known.current)) return;
      if (stored && stored.contentId !== shown.contentId) return;
      if (!stored && !(await store.library.get(id))) {
        setStatus({
          state: "error",
          message: "This course was removed from the library.",
        });
        return;
      }
      known.current = stored;
      foreign.current = undefined;
      // Without a record the course was restarted.
      const progress = refreshAllCompletion(
        course,
        prepareCourse(
          course,
          compatibleProgress(stored, id, shown.contentId, course),
        ),
      );
      setStatus((value) =>
        value.state === "ready" ? { ...value, progress } : value,
      );
    };
    const run = () => void refresh().catch(() => undefined);
    document.addEventListener("visibilitychange", run);
    addEventListener("focus", run);
    addEventListener("theoria-sync-change", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      removeEventListener("focus", run);
      removeEventListener("theoria-sync-change", run);
    };
  }, [course, mode, packageId, saver]);

  useEffect(() => {
    if (mode !== "reader") return;
    const back = () => {
      const lesson = lessonFromAddress(packageId);
      if (lesson) setCurrentLessonId(lesson);
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [mode, packageId]);

  const lessonTitle =
    course &&
    lessonsOf(course).find((lesson) => lesson.id === currentLessonId)?.title;
  useEffect(() => {
    if (mode === "reader" && course && lessonTitle)
      document.title = `${lessonTitle} · ${course.title} · Theoria`;
  }, [course, lessonTitle, mode]);

  const changeLesson = useCallback(
    (next: string) => {
      setCurrentLessonId(next);
      if (mode !== "reader") return;
      openLessonAddress(lessonAddress(packageId, next));
      const progress = latest.current;
      if (progress && progress.currentLessonId !== next)
        commit({
          ...progress,
          currentLessonId: next,
          lastOpenedAt: new Date().toISOString(),
        });
    },
    [commit, mode, packageId],
  );

  if (status.state === "loading") {
    return <ReaderLoading />;
  }
  if (status.state === "error") {
    return (
      <div className="reader-error" role="alert">
        <h1>Reader unavailable</h1>
        <p>{status.message}</p>
        {mode === "reader" ? (
          <Link className="button" href="/library">
            Return to library
          </Link>
        ) : (
          <p>
            Return to Creation Studio and rebuild the preview after fixing the
            draft.
          </p>
        )}
      </div>
    );
  }
  return (
    <>
      {unsaved ? (
        <div className="reader-unsaved" role="alert">
          <p>
            <strong>Your latest answers are not saved.</strong> {unsaved} Keep
            this page open, free some space, then try again.
          </p>
          <Button onClick={saver.retry}>Try again</Button>
          <Button
            className="button-secondary"
            onClick={() =>
              downloadLearnerBackup([
                { title: status.entry.title, progress: status.progress },
              ])
            }
          >
            Download my answers
          </Button>
        </div>
      ) : null}
      <ReaderCoursePresentation
        course={status.course}
        progress={status.progress}
        resolveAsset={status.resolveAsset}
        currentLessonId={currentLessonId ?? lessonsOf(status.course)[0]!.id}
        mode={mode}
        onProgress={commit}
        onLessonChange={changeLesson}
      />
    </>
  );
}
