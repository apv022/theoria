import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ReaderPackage } from "@theoria/mcf-browser";
import { validatePackage } from "mcf-npm/package";
import {
  addActivity,
  addBlock,
  addQuestion,
  authoringLessons,
  blocksOf,
  blockSource,
  duplicateActivity,
  figuresOf,
  figureTemplates,
  figureUses,
  generatedFiles,
  locateBlock,
  moveBlock,
  newPackageFiles,
  newSteps,
  readBlockSource,
  removeBlock,
  updateBlock,
  upgradeToCandidate,
  type AuthoringQuestionType,
} from "../src/index";

const sources = path.resolve(import.meta.dirname, "../../../fixtures/sources");

/** Writes a package, checks it with the real parser, and gives the result. */
async function check(
  files: ReturnType<typeof generatedFiles>,
  assetsOf?: string,
) {
  const root = mkdtempSync(path.join(os.tmpdir(), "theoria-authoring-"));
  try {
    const write = (name: string, bytes: Uint8Array) => {
      mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      writeFileSync(path.join(root, name), bytes);
    };
    for (const file of files) write(file.path, new Uint8Array(file.bytes));
    if (assetsOf)
      for (const entry of readdirSync(path.join(sources, assetsOf, "assets"), {
        recursive: true,
        withFileTypes: true,
      }))
        if (entry.isFile()) {
          const file = path.join(entry.parentPath, entry.name);
          write(
            path.relative(path.join(sources, assetsOf), file),
            readFileSync(file),
          );
        }
    return await validatePackage(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const valid = async (...input: Parameters<typeof check>) => {
  const result = await check(...input);
  assert.deepEqual(
    result.diagnostics.filter((item) => item.severity === "error"),
    [],
  );
  return result.package as ReaderPackage;
};

/** The course without where it lies and how its text is spaced. */
const meaning = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, item: unknown) =>
      key === "root" || key === "diagnostics"
        ? undefined
        : key === "content" && typeof item === "string"
          ? item.trim().replace(/\n{2,}/g, "\n\n")
          : item,
    ),
  );

for (const name of ["interactive-showcase", "new-questions-1.2"])
  test(`the forms write ${name} without losing anything`, async () => {
    const { package: before } = await validatePackage(path.join(sources, name));
    const after = await valid(generatedFiles(before as ReaderPackage), name);
    assert.deepEqual(meaning(after), meaning(before));
    // Written once more, it is the same source.
    assert.deepEqual(
      generatedFiles(after).map((file) => new TextDecoder().decode(file.bytes)),
      generatedFiles(before as ReaderPackage).map((file) =>
        new TextDecoder().decode(file.bytes),
      ),
    );
  });

const draft = async () =>
  upgradeToCandidate(
    await valid(newPackageFiles("lesson", "Draft", "org.example.draft")),
  );

test("every template is a valid figure that says what it shows", async () => {
  assert.equal(figureTemplates.length, 15);
  let pkg = await draft();
  for (const { figure } of figureTemplates) {
    assert.ok(figure.description.length > 60, figure.id);
    assert.ok(figure.fallback, figure.id);
    pkg = addBlock(pkg, "welcome", "welcome-notes", {
      kind: "figure",
      figure,
    }).package;
  }
  const after = await valid(generatedFiles(pkg));
  assert.deepEqual(
    figuresOf(authoringLessons(after)[0]),
    figureTemplates.map(({ figure }) => figure),
  );
});

test("a new question of every type is valid", async () => {
  let pkg = await draft();
  const plot = figureTemplates[0]!.figure;
  pkg = addBlock(pkg, "welcome", "welcome-notes", {
    kind: "figure",
    figure: plot,
  }).package;
  pkg = addBlock(pkg, "welcome", "welcome-notes", newSteps()).package;
  const added = addActivity(pkg, "welcome", "practice");
  pkg = added.package;
  for (const type of [
    "multiple_choice",
    "expression",
    "matrix",
    "manipulative",
    "observation",
    "code",
  ] satisfies AuthoringQuestionType[])
    pkg = addQuestion(pkg, "welcome", added.activityId, type, plot).package;
  const after = await valid(generatedFiles(pkg));
  assert.equal(authoringLessons(after)[0]!.activities[1]!.questions.length, 6);
  assert.throws(
    () => addQuestion(pkg, "welcome", added.activityId, "manipulative"),
    /Add a figure/,
  );
});

test("figures are renamed, moved, copied and removed with what belongs to them", async () => {
  const { package: value } = await validatePackage(
    path.join(sources, "new-questions-1.2"),
  );
  let pkg = value as ReaderPackage;
  const lesson = () => authoringLessons(pkg)[0]!;
  const line = figuresOf(lesson())[0]!;
  pkg = updateBlock(pkg, "new-questions", "line", {
    kind: "figure",
    figure: { ...line, id: "best-line" },
  });
  assert.equal(figureUses(lesson(), "line").length, 0);
  assert.equal(figureUses(lesson(), "best-line").length, 5);
  assert.throws(
    () => removeBlock(pkg, "new-questions", "best-line"),
    /First take this figure out of question “fit”/,
  );
  pkg = moveBlock(pkg, "new-questions", "best-line", -1);
  assert.match(
    lesson().activities[0]!.content,
    /^<div data-mcf-figure="best-line"><\/div>/,
  );
  pkg = duplicateActivity(pkg, "new-questions", "try").package;
  assert.deepEqual(
    blocksOf(lesson()).map(({ block }) =>
      block.kind === "figure" ? block.figure.id : block.steps.id,
    ),
    ["best-line", "slope", "best-line-copy", "slope-copy"],
  );
  pkg = removeBlock(pkg, "new-questions", "slope");
  const after = await valid(generatedFiles(pkg), "new-questions-1.2");
  assert.deepEqual(
    authoringLessons(after)[0]!.activities[3]!.questions.map(
      (question) => question.figure,
    ),
    ["best-line-copy", undefined, undefined, undefined],
  );
});

test("the source of a figure can be read, and a problem found at its line", async () => {
  const text = readFileSync(
    path.join(sources, "new-questions-1.2/lesson.mcf"),
    "utf8",
  );
  const found = locateBlock(text, "figure", "line")!;
  assert.equal(text.split("\n")[found.line - 1], "id: line");
  const read = readBlockSource(found.source);
  assert.ok("value" in read);
  if ("value" in read)
    assert.deepEqual(readBlockSource(blockSource(read.value as never)), read);
  const broken = readBlockSource("id: a\nviews: [\n  - type");
  assert.ok("message" in broken && broken.line >= 2);
});
