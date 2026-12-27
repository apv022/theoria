import assert from "node:assert/strict";
import test from "node:test";
import {
  countSentences,
  countWords,
  earnedPoints,
  evaluateQuestion,
  evaluateResponse,
  foldCase,
  parseNumber,
  type ReaderQuestion,
} from "../src/index";

const question = (patch: Partial<ReaderQuestion>): ReaderQuestion =>
  ({
    id: "q",
    type: "numeric",
    prompt: "",
    points: 1,
    required: true,
    ...patch,
  }) as ReaderQuestion;

test("counts words the way section 14.7 defines, not by spaces", () => {
  assert.equal(countWords("one two  three\nfour"), 4);
  assert.equal(countWords("state-of-the-art"), 4);
  assert.equal(countWords("don't"), 2);
  assert.equal(countWords("cause - effect"), 2);
  assert.equal(countWords("- **bold** and `code`"), 3);
  assert.equal(countWords("| a | b |"), 2);
  assert.equal(countWords("... !!!"), 0);
  assert.equal(countWords("één twee"), 2);
});

test("counts a sentence only when it ends in a full stop, ! or ?", () => {
  assert.equal(countSentences("One. Two! Three?"), 3);
  assert.equal(countSentences("One. And then"), 1);
  assert.equal(countSentences("no ending"), 0);
  assert.equal(countSentences("Wait... what?!"), 2);
  assert.equal(countSentences(" . . ."), 0);
});

test("keywords use case folding, whole words and both spellings of an accent", () => {
  const essay = (response: string, keywords: string[], minimum?: number) =>
    evaluateResponse(
      question({
        type: "open_response",
        keywords,
        ...(minimum === undefined ? {} : { minimum_keywords: minimum }),
      }),
      response,
      false,
    ).complete;
  assert.equal(essay("Die STRASSE", ["Straße"]), true);
  assert.equal(essay("the re\u0301sume\u0301", ["R\u00c9SUM\u00c9"]), true);
  assert.equal(essay("Velocities change", ["velocity"]), false);
  assert.equal(essay("the chain\nrule applies", ["chain rule"]), true);
  assert.equal(essay("the chain ruler", ["chain rule"]), false);
  assert.equal(essay("I write C", ["C++"]), false);
  assert.equal(essay("I write C++.", ["C++"]), true);
  // The same keyword twice can't be found twice, so it can't be required twice.
  assert.equal(essay("force", ["force", "force"]), true);
  assert.equal(essay("mass only", ["mass", "force"], 1), true);
});

test("a requirement of whitespace is never met by whitespace", () => {
  const optional = question({ type: "open_response", minimum_words: 1 });
  assert.equal(evaluateResponse(optional, "   ", false).complete, false);
});

test("case folding does not depend on the language of the device", () => {
  assert.equal(foldCase("TITLE"), foldCase("title"));
  assert.equal(foldCase("ΟΔΟΣ"), foldCase("οδοσ"));
  assert.equal(foldCase("ẞ"), foldCase("ss"));
  assert.notEqual(foldCase("ı"), foldCase("i"));
  const short = question({ type: "short_answer", answer: "Weiß" });
  assert.equal(evaluateQuestion(short, " WEISS "), true);
});

test("reads numbers people type and leaves the rest alone", () => {
  assert.deepEqual(parseNumber(" -2.5e3 "), { value: -2500 });
  assert.deepEqual(parseNumber("\u22124"), { value: -4 });
  assert.deepEqual(parseNumber("9.8 m/s"), { value: 9.8, unit: "m/s" });
  assert.equal(parseNumber("1,000"), undefined);
  assert.equal(parseNumber("1 2"), undefined);
  assert.equal(parseNumber("Infinity"), undefined);
  assert.equal(parseNumber("0x10")?.value, 0);
});

test("a typed unit has to be the authored unit", () => {
  const speed = question({ answer: 10, unit: "m/s" });
  assert.equal(evaluateQuestion(speed, "10"), true);
  assert.equal(evaluateQuestion(speed, "10 m/s"), true);
  assert.equal(evaluateQuestion(speed, "10 km/h"), false);
  assert.equal(evaluateQuestion(speed, "10 M/S"), false);
  assert.match(
    evaluateResponse(speed, "10 km/h", true).feedback[0]!,
    /expected in m\/s/,
  );
  // Without an authored unit, words after the number aren't an answer.
  assert.equal(
    evaluateResponse(question({ answer: 10 }), "10 apples", true).complete,
    false,
  );
});

test("tolerance includes its edges in spite of binary rounding", () => {
  const near = question({ answer: 2.5, tolerance: 0.1 });
  assert.equal(evaluateQuestion(near, "2.6"), true);
  assert.equal(evaluateQuestion(near, "2.4"), true);
  assert.equal(evaluateQuestion(near, "2.6000001"), false);
  const relative = question({ answer: 0.3, tolerance: { relative: 0.1 } });
  assert.equal(evaluateQuestion(relative, "0.33"), true);
  assert.equal(evaluateQuestion(relative, "0.3301"), false);
  const either = question({
    answer: 100,
    tolerance: { absolute: 0.5, relative: 0.02 },
  });
  assert.equal(evaluateQuestion(either, "102"), true);
  const exact = question({ answer: 0 });
  assert.equal(evaluateQuestion(exact, "0.0"), true);
  assert.equal(evaluateQuestion(exact, "1e-300"), false);
});

test("partial credit follows section 14.2 without rounding", () => {
  const select = question({
    type: "multiple_select",
    scoring: "partial",
    points: 1,
    answer: ["a", "b", "c"],
    options: ["a", "b", "c", "d", "e"].map((id) => ({ id, text: id })),
  });
  assert.equal(earnedPoints(select, ["a", "b"]), 2 / 3);
  assert.equal(earnedPoints(select, ["a", "b", "d"]), 2 / 3 - 1 / 2);
  assert.equal(earnedPoints(select, ["d", "e"]), 0);
  const all = question({
    ...select,
    answer: ["a", "b"],
    options: ["a", "b"].map((id) => ({ id, text: id })),
  });
  assert.equal(earnedPoints(all, ["a"]), 0.5);
});
