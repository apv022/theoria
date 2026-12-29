// What the browser tests know about a course: packages to import, right and wrong answers, and how to give them.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { zipSync, unzipSync } = createRequire(
  path.join(here, "../web/package.json"),
)("fflate");
export { zipSync, unzipSync };

export function folderFiles(folder) {
  const files = {};
  const walk = (at) => {
    for (const entry of fs.readdirSync(path.join(folder, at), {
      withFileTypes: true,
    })) {
      const name = path.posix.join(at, entry.name);
      if (entry.isDirectory()) walk(name);
      else
        files[name] = new Uint8Array(fs.readFileSync(path.join(folder, name)));
    }
  };
  walk("");
  return files;
}
export const testdata = (name) =>
  folderFiles(path.join(here, "../testdata", name));
/** A package the website's tests use too. */
export const fixture = (name) =>
  folderFiles(path.join(here, "../../../fixtures/sources", name));
/** The same files with some of them changed: `{ "manifest.yaml": (text) => text }`. */
export function changed(files, edits) {
  const next = { ...files };
  for (const [name, edit] of Object.entries(edits)) {
    if (!next[name]) throw new Error(`no file ${name}`);
    next[name] = new TextEncoder().encode(
      edit(new TextDecoder().decode(next[name])),
    );
  }
  return next;
}
export const pick = (name, bytes) => ({
  name,
  mimeType: "application/zip",
  buffer: Buffer.from(bytes),
});

export const lessonsOf = (course) =>
  course.lesson
    ? [course.lesson]
    : (course.lessons ??
      (course.chapters ?? []).flatMap((chapter) => chapter.lessons));

/** A right and a wrong answer, or a complete and an incomplete one where nothing is right or wrong. */
export function answers(q) {
  const wrongNumber = () => {
    const value = Number(q.answer);
    return String(value === 0 ? 7.7 : value * -1.7 - 1);
  };
  switch (q.type) {
    case "multiple_choice":
      return [q.answer, q.options.find((item) => item.id !== q.answer).id];
    case "true_false":
      return [String(q.answer), String(!q.answer)];
    case "multiple_select":
      return [
        q.answer,
        q.options
          .map((item) => item.id)
          .filter((id) => !q.answer.includes(id))
          .slice(0, 1),
      ];
    case "numeric":
      return [String(q.answer), wrongNumber()];
    case "short_answer":
      return [String((q.answers ?? [q.answer])[0]), "something else"];
    case "matching": {
      const ids = q.premises.map((item) => item.id);
      const other = ids.find((id) => q.answer[id] !== q.answer[ids[0]]);
      return [
        q.answer,
        { ...q.answer, [ids[0]]: q.answer[other], [other]: q.answer[ids[0]] },
      ];
    }
    case "ordering":
      return [q.answer, [...q.answer].reverse()];
    case "expression":
      return [
        String(q.answer),
        `(${q.answer})*3 + 7*${q.variables?.[0]?.id ?? "1"}`,
      ];
    case "matrix":
      return [q.answer, q.answer.map((row) => row.map(() => 98.5))];
    case "manipulative":
      // The figure as it stands never satisfies every check.
      return [q.answer, {}];
    case "observation": {
      const row = Object.fromEntries(
        q.columns.map(({ id, type }) => [id, type === "text" ? "seen" : 1.5]),
      );
      return [
        Array(q.minimum_rows ?? 1).fill(row),
        [{ ...row, [q.columns[0].id]: null }],
      ];
    }
    case "code":
      return [q.solution ?? `${q.starter ?? ""}# done`, q.starter ?? ""];
    default: {
      const words = Array(Math.max(q.minimum_words ?? 0, 12))
        .fill("reason")
        .join(" ");
      return [
        `Because ${(q.keywords ?? []).join(" ")} ${words}.${" Another sentence.".repeat(q.minimum_sentences ?? 1)}`,
        "",
      ];
    }
  }
}

/** Gives an answer in the page the way a person does. */
export async function give(page, box, q, value) {
  switch (q.type) {
    case "multiple_choice":
    case "true_false":
      await box
        .locator(`input[type=radio][value="${value}"]`)
        .check({ force: true });
      return;
    case "multiple_select":
      for (const input of await box.locator("input[type=checkbox]").all())
        await input.setChecked(
          value.includes(await input.getAttribute("value")),
          { force: true },
        );
      return;
    case "matching":
      for (const [premise, response] of Object.entries(value))
        await box
          .locator(`[id="${q.id}-${premise}-${response}"]`)
          .check({ force: true });
      return;
    case "ordering": {
      const items = box.locator(".ordering-control li > div");
      for (let index = 0; index < value.length; index++)
        for (;;) {
          const ids = await items.evaluateAll((all) =>
            all.map((item) => item.id),
          );
          const at = ids.indexOf(`ordering-${q.id}-${value[index]}`);
          if (at <= index) break;
          await box
            .getByRole("button", {
              name: `Move item ${at + 1} up`,
              exact: true,
            })
            .click();
        }
      return;
    }
    case "expression":
      await box.locator(".mcf-input input[type=text]").fill(String(value));
      return;
    case "code":
      await box.locator(".mcf-input textarea").fill(value);
      return;
    case "matrix":
      for (const [index, entry] of value.flat().entries())
        await box
          .locator(".mcf-input input")
          .nth(index)
          .fill(String(entry ?? ""));
      return;
    case "manipulative": {
      // In the figure beside the question, or in its own copy.
      const figure = (await box.locator(".question-figure").count())
        ? box.locator(".question-figure")
        : page.locator(`[id$=":${q.figure}"].reader-figure`);
      const parameters = await page.evaluate(
        ({ key, name }) =>
          fetch(`/x/course/${key}`)
            .then((answer) => answer.text())
            .then((text) => {
              let found;
              JSON.parse(text, (_, item) => {
                if (item?.id === name && item.views) found = item.parameters;
                return item;
              });
              return found;
            }),
        { key: page.url().split("/read/")[1].split("/")[0], name: q.figure },
      );
      for (const [index, { id, type, choices }] of parameters.entries()) {
        if (!(id in value)) continue;
        const control = figure.locator(".mcf-control").nth(index);
        if (type === "boolean")
          await control.locator("input").setChecked(value[id], { force: true });
        else if (type === "choice")
          await control
            .locator("input")
            .nth(choices.findIndex((choice) => choice.value === value[id]))
            .check({ force: true });
        else {
          await control.locator("input[type=number]").fill(String(value[id]));
          await control.locator("input[type=number]").press("Enter");
        }
      }
      return;
    }
    case "observation":
      for (const [index, row] of value.entries()) {
        if (index) await box.getByRole("button", { name: "Add a row" }).click();
        const line = box.locator(".mcf-input tbody tr").nth(index);
        for (const [at, { id }] of q.columns.entries())
          await line
            .locator("input")
            .nth(at)
            .fill(String(row[id] ?? ""));
      }
      return;
    default:
      await box
        .locator(".reader-responses")
        .locator("textarea, input")
        .first()
        .fill(String(value));
  }
}
export const place = (page, ...ids) =>
  page.locator(`[id="place-${ids.join(":")}"]`);
