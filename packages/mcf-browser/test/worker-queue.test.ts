import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { zipSync } from "fflate";
import type { EngineResult } from "../src/types";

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

const lesson = (id: string): ArrayBuffer => {
  const text = new TextEncoder();
  const zip = zipSync({
    "manifest.yaml": text.encode(
      `mcf: "1.1"\nkind: lesson\nid: org.example.${id}\ntitle: "${id}"\nlanguage: en\nversion: "1.0.0"\nentry: lesson.mcf\n`,
    ),
    "lesson.mcf": text.encode(
      `---\nid: ${id}\ntitle: "${id}"\n---\n\n:::mcf-activity\ntype: notes\nid: text\ntitle: "Text"\n:::\n\n${id}\n\n:::mcf-end\n`,
    ),
  });
  return zip.buffer.slice(0, zip.byteLength) as ArrayBuffer;
};

test("two packages checked at the same time keep their own content", async () => {
  const { executeEngineRequest } = await import("../src/worker-core");
  const check = (id: string): Promise<EngineResult> =>
    executeEngineRequest(
      id,
      "validate",
      { type: "archive", name: id, bytes: lesson(id) },
      () => undefined,
    );
  const results = await Promise.all(["one", "two", "three"].map(check));
  assert.deepEqual(
    results.map((result) =>
      result.status === "ok" ? result.summary.manifest.title : result,
    ),
    ["one", "two", "three"],
  );
});
