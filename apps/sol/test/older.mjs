// Records of an earlier build open in this one with the same verdicts, and an MCF 1.2 edition of a course takes them over.
//   OLD_BUNDLE=/folder/an/earlier/build.sh/left   COURSES=/folder/with/*.mcf.zip   node apps/sol/test/older.mjs
import fs from "node:fs";
import path from "node:path";
import {
  answers,
  changed,
  lessonsOf,
  pick,
  place,
  unzipSync,
  zipSync,
} from "./course.mjs";
import {
  assert,
  equal,
  startBrowser,
  startSols,
  steps,
  until,
} from "./stage.mjs";

const stage = startSols();
const browser = await startBrowser();
const { step, finish } = steps(browser);
const folder = process.env.COURSES;
const zips = fs.readdirSync(folder).filter((name) => name.endsWith(".mcf.zip"));
const wanted = Number(process.env.ANSWERS ?? 24);

let ada, page, url;
const before = new Map();
const progress = (key) => ada.do("progress", "--course", key);
const courseOf = (key) =>
  page.evaluate(
    (id) => fetch(`/x/course/${id}`).then((answer) => answer.json()),
    key,
  );
/** What the page shows beside the answered questions. */
const verdicts = async (key, given) => {
  const shown = [];
  let at;
  for (const { lesson, activity, question } of given) {
    if (at !== lesson)
      await page.goto(new URL(`/read/${key}/${lesson}`, url).href);
    at = lesson;
    const box = place(page, lesson, activity, question);
    await box.waitFor();
    shown.push([
      question,
      await box
        .locator("input:checked")
        .evaluateAll((all) => all.map((item) => item.value)),
      await box
        .locator(".question-verdict > *")
        .evaluateAll((all) =>
          all.map((item) => [item.dataset.verdict, item.textContent]),
        ),
    ]);
  }
  // The page tells the program a moment later where it was.
  await until(
    async () => (await progress(key)).at === at,
    `${key}: the last place did not arrive`,
  );
  return shown;
};

try {
  await step("study with the earlier build", async () => {
    ada = await stage.device("Ada");
    url = await ada.install(process.env.OLD_BUNDLE);
    page = await browser.page("Ada");
    await page.goto(url);
    for (const name of zips)
      await ada.do("import", "--path", path.join(folder, name));
    for (const { key } of await ada.do("library")) {
      const given = [];
      const types = {};
      for (const lesson of lessonsOf(await courseOf(key)))
        for (const activity of lesson.activities) {
          if (activity.type !== "practice" || activity.question_pool_size)
            continue;
          for (const q of activity.questions) {
            types[q.type] = (types[q.type] ?? 0) + 1;
            if (types[q.type] > 4 || given.length >= wanted) continue;
            const [right, wrong] = answers(q);
            const value = types[q.type] % 2 ? right : wrong || right;
            const where = {
              course: key,
              lesson: lesson.id,
              activity: activity.id,
              question: q.id,
              response: value,
            };
            await ada.do("answer", "--args", JSON.stringify(where));
            given.push({
              lesson: lesson.id,
              activity: activity.id,
              question: q.id,
            });
          }
        }
      assert(given.length >= 8, `${key}: only ${given.length} answers`);
      // Opening the lessons is part of the record, so the page comes first.
      const shown = await verdicts(key, given);
      before.set(key, {
        given,
        progress: await progress(key),
        verdicts: shown,
      });
    }
  });

  await step("this build: same courses, progress and verdicts", async () => {
    const was = await ada.do("library");
    url = await ada.install();
    await page.goto(url);
    const now = await ada.do("library");
    equal(
      now.map(({ key, version, percent }) => [key, version, percent]),
      was.map(({ key, version, percent }) => [key, version, percent]),
      "library",
    );
    let count = 0;
    for (const [key, old] of before) {
      const now = await progress(key);
      for (const name of Object.keys({ ...old.progress, ...now }))
        if (name !== "studied_at" && name !== "lessons")
          equal(now[name], old.progress[name], `${key} ${name}`);
      for (const [index, lesson] of old.progress.lessons.entries())
        equal(now.lessons[index], lesson, `${key} lesson`);
      equal(await verdicts(key, old.given), old.verdicts, `${key} verdicts`);
      count += old.given.length;
    }
    console.log(`     ${before.size} courses, ${count} answers`);
  });

  await step("an edition in MCF 1.2 keeps the progress", async () => {
    const name = zips[0];
    const files = unzipSync(fs.readFileSync(path.join(folder, name)));
    const manifest = new TextDecoder().decode(files["manifest.yaml"]);
    const id = /^id: *"?([\w.-]+)/m.exec(manifest)[1];
    const { key } = (await ada.do("library")).find((item) =>
      item.key.includes(id),
    );
    const next = changed(files, {
      "manifest.yaml": (text) =>
        text
          .replace(/^mcf: .*$/m, 'mcf: "1.2-rc.1"')
          .replace(/^version: .*$/m, 'version: "9.0.0"'),
    });
    await page.goto(url);
    await page
      .getByTestId("import-file")
      .setInputFiles(pick("edition.mcf.zip", zipSync(next)));
    const dialog = page.getByRole("dialog");
    await dialog.getByText("version 9.0.0").waitFor();
    await browser.shot(page, "edition");
    await dialog.getByRole("button", { name: "Update" }).click();
    await dialog.waitFor({ state: "detached" });
    const { given, progress: old, verdicts: shown } = before.get(key);
    equal((await courseOf(key)).mcf, "1.2-rc.1", "version of the format");
    equal((await progress(key)).percent, old.percent, "percent");
    equal(await verdicts(key, given), shown, "verdicts");
  });
} finally {
  await browser.close();
  await stage.stop();
}
process.exit(finish());
