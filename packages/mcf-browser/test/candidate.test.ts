import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import type { PackageInput } from "../src/types";

// The site's build swaps these modules in the same way (apps/web/next.config.ts).
const shims: Readonly<Record<string, string>> = {
  "node:fs/promises": "fs-promises",
  "node:path": "path",
  "node:crypto": "crypto",
};
registerHooks({
  resolve(specifier, context, next) {
    const shim = context.parentURL?.includes("mcf-npm")
      ? (shims[specifier] ??
        (specifier.endsWith("package-reader.js")
          ? "package-reader"
          : undefined))
      : undefined;
    return next(
      shim
        ? new URL(`../src/shims/${shim}.ts`, import.meta.url).href
        : specifier,
      context,
    );
  },
});

const fixture = (name: string): PackageInput => {
  const root = path.resolve(
    import.meta.dirname,
    "../../../fixtures/sources",
    name,
  );
  return {
    type: "directory",
    name,
    files: readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => ({
        path: `${name}/${path.relative(root, file).replaceAll("\\", "/")}`,
        bytes: new Uint8Array(readFileSync(file)).buffer as ArrayBuffer,
      })),
  };
};
const run = async (
  operation: "inspect" | "compile" | "downlevel",
  input: PackageInput,
) =>
  (await import("../src/worker-core")).executeEngineRequest(
    "id",
    operation,
    input,
    () => undefined,
  );

test("a course of the 1.2 candidate opens, with the rows of its data files", async () => {
  const course = await run("inspect", fixture("interactive-showcase"));
  assert.equal(course.status, "ok");
  if (course.status !== "ok") return assert.fail(JSON.stringify(course));
  assert.equal(course.summary.manifest.mcf, "1.2-rc.1");
  assert.equal(course.summary.lessonCount, 16);

  const lesson = await run("inspect", fixture("new-questions-1.2"));
  assert.equal(lesson.status, "ok");
  if (lesson.status !== "ok" || lesson.readerPackage.kind !== "lesson") return;
  const block = lesson.readerPackage.lesson.activities[0]!.blocks!.find(
    (item) => item.kind === "figure",
  ) as { datasets?: unknown };
  assert.deepEqual(block.datasets, {
    run: [
      [0, 0],
      [1, 2],
      [2, 4.1],
      [3, 5.9],
    ],
  });
});

test("the candidate can be written as MCF 1.1, which opens and says what it lost", async () => {
  const result = await run("downlevel", fixture("new-questions-1.2"));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  const { files, report } = result.downlevel!;
  assert.deepEqual(
    report.map((item) => item.object),
    [
      "line",
      "slope",
      "fit",
      "derivative",
      "inverse",
      "weight",
      "table",
      "double",
      "exam-fit",
      "antiderivative",
      "read-off",
    ],
  );
  const older = await run("inspect", { type: "directory", name: "x", files });
  assert.equal(older.status, "ok");
  if (older.status === "ok") assert.equal(older.summary.manifest.mcf, "1.1");
  const again = await run("downlevel", { type: "directory", name: "x", files });
  assert.equal(again.status, "unsupported");
});

test("the compiled page of a candidate course holds its 1.1 form", async () => {
  const { extractCompiledIndex } = await import("../src/preview");
  const result = await run("compile", fixture("new-questions-1.2"));
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  const page = extractCompiledIndex(result.compiledArtifact!);
  assert.match(page, /Four measured points and a line/);
  assert.doesNotMatch(page, /mcf-figure/);
});
