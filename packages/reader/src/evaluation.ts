import {
  evaluateResponse as judge,
  type ResponseResult,
} from "mcf-npm/evaluate";
import {
  questionFigure,
  type ReaderActivity,
  type ReaderQuestion,
} from "./model";

export interface EvaluationResult {
  readonly complete: boolean;
  readonly correct: boolean | null;
  readonly earned: number | null;
  readonly feedback: readonly string[];
}

export interface ParsedNumber {
  readonly value: number;
  /** What was typed after the number, trimmed. */
  readonly unit?: string;
}

const numberPattern =
  /^([+\-\u2212]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+\-\u2212]?\d+)?)(?:\s*([^\d\s.,+\-\u2212][\s\S]*))?$/iu;

/** Reads "3.5", "-2e3" or "9.8 m/s". Thousands separators are ambiguous and are not guessed. */
export function parseNumber(value: unknown): ParsedNumber | undefined {
  if (typeof value === "number")
    return Number.isFinite(value) ? { value } : undefined;
  if (typeof value !== "string") return undefined;
  const match = numberPattern.exec(value.trim());
  if (!match) return undefined;
  const parsed = Number(match[1]!.replace(/\u2212/gu, "-"));
  if (!Number.isFinite(parsed)) return undefined;
  const unit = match[2]?.trim();
  return unit ? { value: parsed, unit } : { value: parsed };
}

export const numericResponse = (value: unknown): number | undefined => {
  const parsed = parseNumber(value);
  return parsed && !parsed.unit ? parsed.value : undefined;
};

/**
 * Unicode case folding with what JavaScript offers: upper then lower case, never the device's own
 * locale (in a Turkish locale "I" would become a dotless i and a right answer would be wrong).
 */
export const foldCase = (value: string): string =>
  [...value.replace(/\u1e9e/gu, "ss")]
    .map((character) =>
      character === "\u0131" ? character : character.toUpperCase(),
    )
    .join("")
    .toLowerCase()
    .replace(/\u03c2/gu, "\u03c3");

/** The question types of MCF 1.2. Their inputs belong to the runtime for figures, their rules to mcf-npm. */
const newTypes = new Set<string>([
  "expression",
  "matrix",
  "manipulative",
  "observation",
  "code",
]);
export const hasOwnInput = (question: ReaderQuestion): boolean =>
  newTypes.has(question.type);

const judged = (
  question: ReaderQuestion,
  response: unknown,
): ResponseResult => {
  const figure = questionFigure(question);
  return judge(question, response, {
    ...(figure ? { figure: figure.figure } : {}),
    ...(figure?.rows ? { rows: figure.rows } : {}),
  });
};

/** Whether a stored matrix, table or figure setting can be read for this question. */
export function responseShapeFits(
  question: ReaderQuestion,
  response: unknown,
): boolean {
  if (question.type !== "matrix")
    return judged(question, response).status !== "invalid";
  // An entry can be half typed.
  const answer = question.answer as readonly (readonly unknown[])[];
  return (
    Array.isArray(response) &&
    response.length === answer.length &&
    response.every(
      (row) =>
        Array.isArray(row) &&
        row.length === answer[0]!.length &&
        row.every(
          (entry) =>
            entry === null || ["string", "number"].includes(typeof entry),
        ),
    )
  );
}

/** Whether an automatic verdict counts towards a score. */
export const isScored = (question: ReaderQuestion): boolean =>
  question.type !== "essay" &&
  question.type !== "open_response" &&
  question.type !== "observation" &&
  question.type !== "code" &&
  (question.evaluation === undefined || question.evaluation === "automatic");

/** Whether a person has to judge the answer. */
export const isManual = (question: ReaderQuestion): boolean =>
  question.evaluation === "manual" ||
  (question.evaluation === undefined &&
    (question.type === "essay" || question.type === "code"));

/** Section 13.1: the mode an activity has when its author left it out. */
export function activityEvaluation(
  activity: ReaderActivity,
): NonNullable<ReaderActivity["evaluation"]> {
  if (activity.evaluation) return activity.evaluation;
  if (activity.type === "notes") return "ungraded";
  if (activity.type === "assignment") return "manual";
  const required = activity.questions.filter((question) => question.required);
  if (required.some(isManual)) return "manual";
  if (required.some((question) => question.evaluation === "completion"))
    return "completion";
  return "automatic";
}

export function responseComplete(
  question: ReaderQuestion,
  value: unknown,
): boolean {
  if (hasOwnInput(question)) {
    const { status } = judged(question, value);
    return (
      status !== "unanswered" &&
      status !== "invalid" &&
      status !== "incomplete" &&
      // Half a matrix can be scored, but it is not an answer yet.
      !(
        question.type === "matrix" &&
        (value as unknown[][]).some((row) => row.includes(null))
      )
    );
  }
  switch (question.type) {
    case "multiple_choice":
    case "true_false":
      return typeof value === "string" && value.length > 0;
    case "multiple_select":
      return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((id) => typeof id === "string") &&
        new Set(value).size === value.length
      );
    case "numeric": {
      const parsed = parseNumber(value);
      return parsed !== undefined && (!parsed.unit || Boolean(question.unit));
    }
    case "short_answer":
    case "essay":
    case "open_response":
      return typeof value === "string" && value.trim().length > 0;
    case "matching": {
      if (!value || typeof value !== "object" || Array.isArray(value))
        return false;
      const actual = value as Record<string, unknown>;
      const ids = (question.premises ?? []).map((item) => item.id);
      const selected = ids.map((id) => actual[id]);
      return (
        ids.length > 0 &&
        selected.every((id) => typeof id === "string" && id.length > 0) &&
        (question.reuse_responses || new Set(selected).size === selected.length)
      );
    }
    case "ordering": {
      if (!Array.isArray(value)) return false;
      const expected = (question.items ?? []).map((item) => item.id);
      return (
        value.length === expected.length &&
        new Set(value).size === value.length &&
        value.every((id) => typeof id === "string" && expected.includes(id))
      );
    }
    default:
      return (
        value !== null && value !== undefined && String(value).trim().length > 0
      );
  }
}

function normalizeAnswer(value: string, question: ReaderQuestion): string {
  const settings = question.normalization ?? {};
  if ((settings.unicode ?? "NFC") !== "none")
    value = value.normalize(settings.unicode ?? "NFC");
  if (settings.trim ?? true) value = value.trim();
  if (settings.collapse_whitespace) value = value.replace(/\s+/gu, " ");
  if (!(settings.case_sensitive ?? false)) value = foldCase(value);
  return value;
}

export function evaluateQuestion(
  question: ReaderQuestion,
  response: unknown,
): boolean | null {
  if (!responseComplete(question, response)) return false;
  if (question.evaluation === "manual" || question.evaluation === "ungraded")
    return null;
  if (hasOwnInput(question)) {
    const { fraction } = judged(question, response);
    return fraction === null ? null : fraction === 1;
  }
  switch (question.type) {
    case "multiple_select":
      return (
        JSON.stringify([...(response as string[])].sort()) ===
        JSON.stringify([...(question.answer as string[])].sort())
      );
    case "true_false":
      return (response === "true") === question.answer;
    case "numeric": {
      const tolerance =
        typeof question.tolerance === "number"
          ? { absolute: question.tolerance }
          : (question.tolerance ?? { absolute: 0 });
      const parsed = parseNumber(response)!;
      // Section 14.4: no unit conversion, so another unit is another answer.
      if (parsed.unit && parsed.unit !== question.unit) return false;
      const answer = Number(question.answer);
      const difference = Math.abs(parsed.value - answer);
      // 2.6 is within 0.1 of 2.5, but 2.6 - 2.5 is 0.10000000000000009 in binary. A few units in
      // the last place keep an answer that is exactly on the edge right, as it is on paper.
      const within = (limit: number) =>
        difference <=
        limit +
          (limit > 0
            ? 4 *
              Number.EPSILON *
              Math.max(Math.abs(parsed.value), Math.abs(answer), limit)
            : 0);
      return (
        (tolerance.absolute !== undefined && within(tolerance.absolute)) ||
        (tolerance.relative !== undefined &&
          within(tolerance.relative * Math.abs(answer)))
      );
    }
    case "short_answer":
      return (question.answers ?? [String(question.answer)]).some(
        (answer) =>
          normalizeAnswer(String(response), question) ===
          normalizeAnswer(answer, question),
      );
    case "essay":
    case "open_response":
      return null;
    case "matching": {
      const expected = question.answer as Record<string, string>;
      const actual = response as Record<string, string>;
      return Object.keys(expected).every(
        (key) => actual[key] === expected[key],
      );
    }
    case "ordering":
      return JSON.stringify(response) === JSON.stringify(question.answer);
    default:
      return response === question.answer;
  }
}

export function earnedPoints(
  question: ReaderQuestion,
  response: unknown,
): number {
  if (!responseComplete(question, response)) return 0;
  if (hasOwnInput(question))
    return (judged(question, response).fraction ?? 0) * question.points;
  if (
    question.type === "multiple_choice" &&
    question.options?.some((option) => option.weight !== undefined)
  ) {
    return (
      (question.options.find((option) => option.id === response)?.weight ?? 0) *
      question.points
    );
  }
  if (question.scoring === "partial" && question.type === "multiple_select") {
    const selected = new Set(response as string[]);
    const correct = new Set(question.answer as string[]);
    const incorrectTotal = (question.options?.length ?? 0) - correct.size;
    const correctSelected = [...selected].filter((id) =>
      correct.has(id),
    ).length;
    const incorrectSelected = [...selected].filter(
      (id) => !correct.has(id),
    ).length;
    return (
      Math.max(
        0,
        correctSelected / correct.size -
          (incorrectTotal ? incorrectSelected / incorrectTotal : 0),
      ) * question.points
    );
  }
  if (question.scoring === "partial" && question.type === "matching") {
    const expected = question.answer as Record<string, string>;
    const actual = response as Record<string, string>;
    return (
      (Object.keys(expected).filter((key) => actual[key] === expected[key])
        .length /
        Object.keys(expected).length) *
      question.points
    );
  }
  if (question.scoring === "partial" && question.type === "ordering") {
    const expected = question.answer as string[];
    const actual = response as string[];
    return (
      (expected.filter((value, index) => actual[index] === value).length /
        expected.length) *
      question.points
    );
  }
  return evaluateQuestion(question, response) ? question.points : 0;
}

// Section 14.7: Markdown syntax characters become spaces. The ones that are Unicode punctuation split
// words anyway; these are the symbols, which would otherwise count as words of their own.
const markdownSymbols = /[`<>+|~=]/gu;

const words = (value: string): readonly string[] =>
  value
    .normalize("NFC")
    .replace(markdownSymbols, " ")
    .split(/[\s\u0085\p{P}]+/u)
    .filter(Boolean);

export const countWords = (response: string): number => words(response).length;

/** Section 14.7: a sentence is a non-empty run that ends in ".", "!" or "?". */
export const countSentences = (response: string): number =>
  (response.normalize("NFC").match(/[^.!?]+(?=[.!?])/gu) ?? []).filter(
    (run) => words(run).length > 0,
  ).length;

function keywordMatches(response: string, keywords: readonly string[]): number {
  const text = foldCase(response.normalize("NFC"));
  const spaced = ` ${words(text).join(" ")} `;
  return new Set(
    keywords
      .map((keyword) => foldCase(keyword.normalize("NFC")).trim())
      .filter((keyword) => {
        if (!keyword) return false;
        const tokens = words(keyword);
        // "C++" or "=>" would lose what makes it that keyword, so it is looked up as written.
        return !tokens.length || /[<>+|~=]/u.test(keyword)
          ? text.includes(keyword)
          : spaced.includes(` ${tokens.join(" ")} `);
      }),
  ).size;
}

const missingResponse = (
  question: ReaderQuestion,
  response: unknown,
): string => {
  if (question.type === "numeric" && String(response ?? "").trim())
    return "Enter a number, for example 1250, 0.5 or 2e3. Leave out commas.";
  if (question.type === "matching") return "Match every item first.";
  if (question.type === "ordering") return "Move the items into order first.";
  if (question.type === "manipulative")
    return "Change something in the figure first.";
  if (question.type === "observation") {
    const rows = question.minimum_rows ?? 1;
    return `Fill in at least ${rows} complete row${rows === 1 ? "" : "s"} first.`;
  }
  if (question.type === "matrix" && response !== undefined && response !== null)
    return (
      judged(question, response).message ?? "Fill in every entry of the table."
    );
  if (question.type === "expression")
    return judged(question, response).message ?? "Type an expression first.";
  if (question.type === "code")
    return question.evaluation === "completion"
      ? "Change the given code first."
      : "Write your code first.";
  return "Add a response first.";
};

/**
 * The author's feedback for this answer: what is still open in a figure, or the typical error it
 * shows. Never changes the score.
 */
export function authoredFeedback(
  question: ReaderQuestion,
  response: unknown,
): readonly string[] {
  if (!responseComplete(question, response)) return [];
  if (hasOwnInput(question)) return judged(question, response).feedback;
  if (
    !question.feedback_cases ||
    evaluateQuestion(question, response) !== false ||
    // An answer in another unit is not one of these errors.
    (question.type === "numeric" &&
      (parseNumber(response)?.unit ?? question.unit) !== question.unit)
  )
    return [];
  const rest = { ...question };
  delete rest.answers;
  const found = question.feedback_cases.find((item) =>
    evaluateQuestion(
      {
        ...rest,
        answer: item.answer,
        ...(item.tolerance === undefined ? {} : { tolerance: item.tolerance }),
      },
      response,
    ),
  );
  return found ? [found.feedback] : [];
}

export function evaluateResponse(
  question: ReaderQuestion,
  response: unknown,
  requireCorrect: boolean,
): EvaluationResult {
  if (question.type === "essay" || question.type === "open_response") {
    const value = String(response ?? "");
    const words = countWords(value);
    const sentences = countSentences(value);
    const keywords = new Set(question.keywords ?? []);
    const matches = keywordMatches(value, [...keywords]);
    const feedback: string[] = [];
    if (question.minimum_sentences && sentences < question.minimum_sentences)
      feedback.push(
        `Write at least ${question.minimum_sentences} sentences, each ending in . ! or ?. Current: ${sentences}.`,
      );
    if (question.minimum_words && words < question.minimum_words)
      feedback.push(
        `Write at least ${question.minimum_words} words. Current: ${words}.`,
      );
    const requiredKeywords = question.keywords?.length
      ? (question.minimum_keywords ?? keywords.size)
      : 0;
    if (matches < requiredKeywords)
      feedback.push(
        `Mention at least ${requiredKeywords} required concepts. Current: ${matches}.`,
      );
    if (!feedback.length && !value.trim())
      feedback.push("Write a response before continuing.");
    return {
      complete: feedback.length === 0,
      correct: null,
      earned: null,
      feedback,
    };
  }
  if (!responseComplete(question, response)) {
    return {
      complete: false,
      correct: null,
      earned: 0,
      feedback: [missingResponse(question, response)],
    };
  }
  const correct = evaluateQuestion(question, response);
  const unit =
    question.type === "numeric" ? parseNumber(response)?.unit : undefined;
  return {
    complete: requireCorrect ? correct === true : true,
    correct,
    earned: correct === null ? null : earnedPoints(question, response),
    feedback:
      unit && unit !== question.unit
        ? [
            `The answer is expected in ${question.unit}. Convert it and try again.`,
          ]
        : [],
  };
}
