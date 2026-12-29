import {
  readerFigure,
  type ReaderActivity,
  type ReaderFigure,
  type ReaderQuestion,
  type ReaderSteps,
} from "./model";

export type ActivityPart =
  | { readonly type: "text"; readonly source: string }
  | { readonly type: "question"; readonly question: ReaderQuestion }
  | { readonly type: "figure"; readonly figure: ReaderFigure }
  | { readonly type: "steps"; readonly steps: ReaderSteps }
  /** A question from a question bank that isn't part of this package. */
  | {
      readonly type: "missing-question";
      readonly bank: string;
      readonly question: string;
    };

// The parser leaves one of these lines where a question fence was.
const marker =
  /^<div data-mcf-question(-ref)?="([a-z][a-z0-9._-]*)(?::([a-z][a-z0-9._-]*))?"><\/div>$/;
const linkDefinition = /^ {0,3}\[[^\]\n]+\]:[ \t]*\S.*$/gm;

/**
 * An activity's text and questions in the order they were written. `delivered` holds the questions
 * this learner is given, in delivery order: they take the places of the questions that were drawn,
 * so shuffling moves questions around and leaves the text where it was.
 */
export function activityParts(
  activity: ReaderActivity,
  delivered: readonly ReaderQuestion[] = activity.questions,
): readonly ActivityPart[] {
  const parts = activity.blocks
    ? blockParts(activity, delivered)
    : markedParts(activity, delivered);
  // A reference link can be defined below a question that now splits the text.
  const definitions = activity.content.match(linkDefinition)?.join("\n");
  return definitions && parts.filter((part) => part.type === "text").length > 1
    ? parts.map((part) =>
        part.type === "text"
          ? { ...part, source: `${part.source}\n\n${definitions}` }
          : part,
      )
    : parts;
}

/** MCF 1.2: the parser already gives the parts in order. */
function blockParts(
  activity: ReaderActivity,
  delivered: readonly ReaderQuestion[],
): readonly ActivityPart[] {
  const chosen = new Set(delivered.map((question) => question.id));
  const waiting = [...delivered];
  const parts = (activity.blocks ?? []).flatMap((block): ActivityPart[] => {
    switch (block.kind) {
      case "markdown":
        return block.content.trim()
          ? [{ type: "text", source: block.content }]
          : [];
      case "question":
        return chosen.has(block.id) && waiting.length
          ? [{ type: "question", question: waiting.shift()! }]
          : [];
      case "question_ref":
        return [
          {
            type: "missing-question",
            bank: block.bank,
            question: block.question,
          },
        ];
      case "figure":
        return [{ type: "figure", figure: readerFigure(block) }];
      case "steps":
        return [{ type: "steps", steps: block.steps }];
    }
  });
  return [
    ...parts,
    ...waiting.map((question) => ({ type: "question" as const, question })),
  ];
}

function markedParts(
  activity: ReaderActivity,
  delivered: readonly ReaderQuestion[],
): readonly ActivityPart[] {
  const chosen = new Set(delivered.map((question) => question.id));
  const authored = new Set(activity.questions.map((question) => question.id));
  const waiting = [...delivered];
  const parts: ActivityPart[] = [];
  let lines: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    const source = lines.join("\n");
    if (source.trim()) parts.push({ type: "text", source });
    lines = [];
  };
  for (const line of activity.content.split("\n")) {
    const run = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (run) {
      if (!fence) fence = run[1]!;
      else if (
        run[1]![0] === fence[0] &&
        run[1]!.length >= fence.length &&
        !run[2]!.trim()
      )
        fence = undefined;
    }
    const match = fence ? null : marker.exec(line);
    if (match?.[1] && match[3]) {
      flush();
      parts.push({
        type: "missing-question",
        bank: match[2]!,
        question: match[3],
      });
    } else if (match && !match[1] && authored.has(match[2]!)) {
      flush();
      if (chosen.has(match[2]!) && waiting.length)
        parts.push({ type: "question", question: waiting.shift()! });
    } else lines.push(line);
  }
  flush();
  for (const question of waiting) parts.push({ type: "question", question });
  return parts;
}
