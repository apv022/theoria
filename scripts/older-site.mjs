/* global document, indexedDB */
// Browser data of an earlier build opens in this one with the same verdicts, and an MCF 1.2 edition of a course offers to
// take it over. Both builds must exist (see AGENTS.md); each runs on port 3000 in turn, with one browser profile.
//   OLD_SITE=/checkout/of/an/earlier/commit  COURSES=/folder/with/*.mcf.zip  MCF_GO=/path/to/mcf-go
//   THEORIA_CHROMIUM_PATH=/path/to/chromium  node scripts/older-site.mjs
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  answers,
  changed,
  give,
  lessonsOf,
  place,
  unzipSync,
  zipSync,
} from "../apps/sol/test/course.mjs";
import { assert, equal, steps, until, wait } from "../apps/sol/test/stage.mjs";

const { chromium } = createRequire(
  path.resolve("node_modules/@playwright/test/package.json"),
)("playwright");
const site = "http://127.0.0.1:3000";
const folder = process.env.COURSES;
const wanted = Number(process.env.ANSWERS ?? 16);
/** Choices are pressed by script here: the header of the site covers some of what a robot scrolls to. */
const press = async (box, q, value) => {
  const pick = (selector, on = true) =>
    box.locator(selector).evaluate((input, want) => {
      if (input.checked !== want) input.click();
    }, on);
  if (["multiple_choice", "true_false"].includes(q.type))
    await pick(`input[value="${value}"]`);
  else if (q.type === "multiple_select")
    for (const { id } of q.options)
      await pick(`input[value="${id}"]`, value.includes(id));
  else if (q.type === "matching")
    for (const [premise, response] of Object.entries(value))
      await pick(`[id="${q.id}-${premise}-${response}"]`);
  else await give(box.page(), box, q, value);
};
const courses = fs
  .readdirSync(folder)
  .filter((name) => name.endsWith(".mcf.zip"))
  .map((name) => {
    const file = path.join(folder, name);
    const course = JSON.parse(
      execFileSync(process.env.MCF_GO, ["compile", file], {
        maxBuffer: 1 << 28,
      }),
    );
    return { file, course, given: [], shown: [] };
  });

/** Starts the build in a folder; the answer stops it. */
async function serve(where) {
  const child = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1"],
    {
      cwd: path.join(where, "apps/web"),
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  const over = new Promise((done) => child.once("exit", done));
  await until(
    () => fetch(site).then((answer) => answer.ok),
    `${where} does not start`,
    30000,
  );
  assert(child.exitCode === null, "port 3000 is taken");
  return async () => {
    child.kill("SIGKILL");
    await over;
  };
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "theoria-older-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.THEORIA_CHROMIUM_PATH,
  args: ["--no-sandbox"],
  viewport: { width: 1280, height: 860 },
  reducedMotion: "reduce",
});
context.setDefaultTimeout(20000);
const page = context.pages()[0];
const browser = { pages: [["page", page]], problems: [] };
page.on("pageerror", (reason) => browser.problems.push(reason.message));
const { step, finish } = steps(browser);

const stored = (name) =>
  page.evaluate(
    (store) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("theoria");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result
            .transaction(store)
            .objectStore(store)
            .getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve(all.result);
          };
        };
      }),
    name,
  );
/** Without what every visit changes. */
const records = async () =>
  Object.fromEntries(
    (await stored("progress")).map(({ packageId, questions, assessments }) => [
      packageId,
      { questions, assessments },
    ]),
  );
const card = (title, version) =>
  page
    .locator(".library-card")
    .filter({ hasText: title })
    .filter({ hasText: `v${version}` });
/** Opens a course at a lesson by its own list. */
const read = async ({ course }, lesson, version = course.version) => {
  if (!page.url().includes("/read/")) {
    await page.goto(`${site}/library`);
    await card(course.title, version)
      .getByRole("link", { name: /learning/ })
      .click();
    await page.locator(".reader-lesson h1").waitFor();
  }
  const title = lessonsOf(course).find((item) => item.id === lesson).title;
  const [, route, id] = new URL(page.url()).pathname.split("/");
  await page.goto(`${site}/${route}/${id}/${lesson}`);
  await page.locator(".reader-lesson h1", { hasText: title }).first().waitFor();
  // Nothing may move between looking for an input and clicking it.
  await page.evaluate(async () => {
    const images = [...document.querySelectorAll(".reader-lesson img")];
    for (const image of images) image.loading = "eager";
    await Promise.all(images.map((image) => image.decode().catch(() => {})));
    await document.fonts.ready;
  });
};
const verdict = async (box) => [
  await box
    .locator(".reader-responses input:checked")
    .evaluateAll((all) => all.map((item) => item.id || item.value)),
  await box
    .locator(".question-verdict > *")
    .evaluateAll((all) =>
      all.map((item) => [item.dataset.verdict, item.textContent]),
    ),
];
const verdicts = async (item, version) => {
  await page.goto(`${site}/library`);
  const shown = [];
  let at;
  for (const { lesson, activity, question } of item.given) {
    if (at !== lesson) await read(item, lesson, version);
    at = lesson;
    const box = place(page, lesson, activity, question);
    await box.waitFor();
    shown.push(await verdict(box));
  }
  return shown;
};
const add = async (name, buffer) => {
  await page.goto(`${site}/library`);
  await page
    .getByLabel("Import course file")
    .setInputFiles({ name, mimeType: "application/zip", buffer });
  await page.getByText("was added to this browser").waitFor({ timeout: 60000 });
};

let stop;
let before;
try {
  stop = await serve(process.env.OLD_SITE);
  await step("study with the earlier build", async () => {
    for (const item of courses) {
      await add(path.basename(item.file), fs.readFileSync(item.file));
      const types = {};
      for (const lesson of lessonsOf(item.course))
        for (const activity of lesson.activities) {
          if (activity.type !== "practice" || activity.question_pool_size)
            continue;
          for (const q of activity.questions ?? []) {
            types[q.type] = (types[q.type] ?? 0) + 1;
            if (types[q.type] > 3 || item.given.length >= wanted) continue;
            const last = item.given.at(-1)?.lesson;
            if (last !== lesson.id) await read(item, lesson.id);
            const box = place(page, lesson.id, activity.id, q.id);
            await box.evaluate((node) =>
              node.scrollIntoView({ block: "center", behavior: "instant" }),
            );
            const [right, wrong] = answers(q);
            await press(box, q, types[q.type] % 2 ? right : wrong || right);
            await box.getByRole("button", { name: /^(Check|Submit)/ }).click();
            await box.locator(".question-verdict > *").first().waitFor();
            item.given.push({
              lesson: lesson.id,
              activity: activity.id,
              question: q.id,
            });
          }
        }
      assert(item.given.length >= 8, `only ${item.given.length} answers`);
      item.shown = await verdicts(item);
    }
    await wait(500);
    before = { library: await stored("library"), records: await records() };
  });
  await stop();
  stop = await serve(".");

  await step("this build: same courses, answers and verdicts", async () => {
    await page.goto(`${site}/library`);
    const ids = (list) => list.map((entry) => entry.packageId).sort();
    equal(ids(await stored("library")), ids(before.library), "package ids");
    let count = 0;
    for (const item of courses) {
      const now = await verdicts(item);
      for (const [index, shown] of item.shown.entries())
        equal(
          now[index],
          shown,
          `${item.course.id} ${JSON.stringify(item.given[index])}`,
        );
      count += item.given.length;
    }
    equal(await records(), before.records, "records");
    console.log(`     ${courses.length} courses, ${count} answers`);
  });

  await step(
    "an edition in MCF 1.2 offers to bring the answers over",
    async () => {
      const [item] = courses;
      const next = changed(unzipSync(fs.readFileSync(item.file)), {
        "manifest.yaml": (text) =>
          text
            .replace(/^mcf: .*$/m, 'mcf: "1.2-rc.1"')
            .replace(/^version: .*$/m, 'version: "9.0.0"'),
      });
      await add("edition.mcf.zip", Buffer.from(zipSync(next)));
      const edition = card(item.course.title, "9.0.0");
      await edition
        .getByText(`You have answers in version ${item.course.version}.`)
        .waitFor();
      page.once("dialog", (dialog) => void dialog.accept());
      await edition.getByRole("button", { name: "Bring them over" }).click();
      await page
        .getByText(
          `${item.given.length} answers from version ${item.course.version} `,
        )
        .waitFor();
      const now = await verdicts(item, "9.0.0");
      for (const [index, shown] of item.shown.entries())
        equal(now[index], shown, JSON.stringify(item.given[index]));
    },
  );
} finally {
  await context.close();
  await stop?.();
  fs.rmSync(profile, { recursive: true, force: true });
}
process.exit(finish());
