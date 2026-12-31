// Studying in a real Sol: import, read, answer, hand in, review, search, notes, study mode, a restart, an update and a
// rollback, export, bad files, drafts, a backup, and the same through `sol do`.
//   COURSES=/folder/with/*.mcf.zip   real courses to add to the ones in testdata
//   OLDER=/folder/with/*.mcf.zip     earlier versions of some of them
import fs from "node:fs";
import path from "node:path";
import {
  answers,
  changed,
  give,
  lessonsOf,
  pick,
  place,
  testdata,
  unzipSync,
  zipSync,
} from "./course.mjs";
import {
  assert,
  equal,
  PHONE,
  startBrowser,
  startSols,
  steps,
  until,
  wait,
} from "./stage.mjs";

const stage = startSols();
const browser = await startBrowser();
const { step, finish } = steps(browser);
const zipsIn = (folder) =>
  folder
    ? fs
        .readdirSync(folder)
        .filter((name) => name.endsWith(".mcf.zip"))
        .map((name) => pick(name, fs.readFileSync(path.join(folder, name))))
    : [];
const real = zipsIn(process.env.COURSES);
const older = zipsIn(process.env.OLDER);
const showcase = testdata("feature-showcase");
const showcaseZip = pick("showcase.mcf.zip", zipSync(showcase));

let ada, page, url;
const file = (name) => path.join(ada.dir, name);
const go = async (where) => {
  await page.goto(new URL(where, url).href);
  await page.locator("main h1, .reader-lesson h1").first().waitFor();
};
const courseOf = (key) =>
  page.evaluate(
    (id) => fetch(`/x/course/${id}`).then((answer) => answer.json()),
    encodeURIComponent(key),
  );
const say = (text) =>
  page.locator(".ui-toast", { hasText: text }).first().waitFor();
const openLesson = async (key, lesson) => {
  await go(`/read/${key}/${lesson}`);
  await page.locator(".reader-lesson").waitFor();
};
const saved = (key, check) =>
  until(
    async () => check(await ada.do("progress", "--course", key)),
    "the record did not arrive in Sol",
  );
const menu = async (label, item) => {
  await page.getByRole("button", { name: label }).click();
  await page.getByRole("menuitemradio", { name: item }).click();
};

try {
  await step("install and open", async () => {
    ada = await stage.device("Ada");
    url = await ada.install();
    page = await browser.page("Ada");
    await go("/");
    await page
      .getByRole("heading", { name: "Add your first course" })
      .waitFor();
  });

  await step(`import ${real.length + 1} courses`, async () => {
    await page.getByTestId("import-file").setInputFiles([showcaseZip, ...real]);
    await until(
      async () =>
        (await page.getByTestId("course").count()) === real.length + 1,
      "not every course arrived",
      60000,
    );
    const rows = await ada.do("library");
    equal(rows.length, real.length + 1, "courses in sol do theoria.library");
  });

  const seen = new Set();
  const counts = {};
  /** Every kind of question the course has, wrong first and then right. */
  const study = async (key) => {
    const course = await courseOf(key);
    for (const lesson of lessonsOf(course)) {
      for (const activity of lesson.activities) {
        if (activity.type !== "practice") continue;
        const list = activity.questions.filter(
          (q) => !seen.has(`${key} ${q.type}`),
        );
        if (!list.length) continue;
        await openLesson(key, lesson.id);
        for (const q of list) {
          if (seen.has(`${key} ${q.type}`)) continue;
          seen.add(`${key} ${q.type}`);
          const box = place(page, lesson.id, activity.id, q.id);
          if (!(await box.count())) continue; // not drawn from its pool
          const [right, wrong] = answers(q);
          const check = box.getByRole("button", { name: /^(Check|Submit)/ });
          const verdict = box.locator(".question-verdict");
          // Nobody judges these here.
          const free =
            ["essay", "open_response", "observation", "code"].includes(
              q.type,
            ) || (q.evaluation ?? "automatic") !== "automatic";
          if (q.type === "manipulative") {
            await check.click();
            await box.getByText("Change something in the figure").waitFor();
          } else if (q.type === "observation") {
            await give(page, box, q, wrong);
            await check.click();
            await box.getByText(/^Fill in at least/).waitFor();
          } else if (!free) {
            await give(page, box, q, wrong);
            await check.click();
            await verdict.getByText(/Not quite|Partly/).waitFor();
          }
          await give(page, box, q, right);
          await check.click();
          if (!free) await verdict.getByText(/^Correct/).waitFor();
          const row = await until(async () => {
            const shown = await ada.do(
              "show",
              "--course",
              key,
              "--lesson",
              lesson.id,
            );
            const found = JSON.stringify(shown);
            return found.includes(q.id) && shown;
          }, "theoria.show does not know the lesson");
          void row;
          counts[q.type] = (counts[q.type] ?? 0) + 1;
        }
      }
    }
  };
  const keys = async () =>
    (await ada.do("library")).map((course) => course.key);

  await step("answer every kind of question in every course", async () => {
    for (const key of await keys()) await study(key);
    console.log(
      "     " +
        Object.entries(counts)
          .map(([type, n]) => `${type} ${n}`)
          .join(", "),
    );
    assert(Object.keys(counts).length >= 8, `only ${Object.keys(counts)}`);
  });

  const submitted = {};
  await step(
    "submit an assessment in every course, reload, same score",
    async () => {
      for (const key of await keys()) {
        const course = await courseOf(key);
        const lesson = lessonsOf(course).find((item) =>
          item.activities.some((a) => a.type === "assessment"),
        );
        const activity = lesson.activities.find((a) => a.type === "assessment");
        await openLesson(key, lesson.id);
        const area = place(page, lesson.id, activity.id);
        for (const q of activity.questions) {
          const box = place(page, lesson.id, activity.id, q.id);
          if (await box.count()) await give(page, box, q, answers(q)[0]);
        }
        await area.getByRole("button", { name: "Submit assessment" }).click();
        const result = area.locator(".assessment-result").first();
        await result.getByText("100%").waitFor();
        const text = await result.innerText();
        const row = await saved(key, (progress) => {
          const found = JSON.stringify(progress);
          return found.includes(activity.id) && progress;
        });
        submitted[key] = {
          lesson: lesson.id,
          activity: activity.id,
          text,
          percent: row.percent,
        };
        await page.reload();
        equal(await result.innerText(), text, `${key} after a reload`);
      }
    },
  );

  await step("a restart of Sol keeps everything", async () => {
    const before = await ada.do("progress");
    await ada.stop();
    await page
      .getByText(/connects again by itself|Not saved yet/)
      .first()
      .waitFor();
    // What is written while Sol is away is sent when it is back.
    await ada.start();
    await ada.open();
    equal(await ada.do("progress"), before, "progress after the restart");
    const [key, was] = Object.entries(submitted)[0];
    await openLesson(key, was.lesson);
    equal(
      await place(page, was.lesson, was.activity)
        .locator(".assessment-result")
        .first()
        .innerText(),
      was.text,
      "the score",
    );
  });

  await step(
    "a crash of Sol keeps the last answer, and answers given meanwhile are sent",
    async () => {
      await openLesson("feature-showcase", "features");
      const box = place(page, "features", "question-showcase", "short");
      await box.locator("input").fill("before the crash");
      await until(
        async () =>
          JSON.stringify(
            await page.evaluate(() =>
              fetch("/x/learn/feature-showcase").then((r) => r.json()),
            ),
          ).includes("before the crash"),
        "not stored",
      );
      await ada.stop("SIGKILL");
      await box.locator("input").fill("while Sol was away");
      await page.locator(".reader-unsaved").waitFor();
      await ada.start();
      await ada.open();
      await until(
        async () =>
          JSON.stringify(
            await page.evaluate(() =>
              fetch("/x/learn/feature-showcase").then((r) => r.json()),
            ),
          ).includes("while Sol was away"),
        "the answer was not sent",
        30000,
      );
      await page.locator(".reader-unsaved").waitFor({ state: "detached" });
    },
  );

  await step("bookmark, note and highlight, here and in sol do", async () => {
    await openLesson("feature-showcase", "features");
    await page.locator(".lesson-tools .bookmark-button").click();
    await page.getByRole("button", { name: "Add a note" }).click();
    await page
      .getByRole("dialog")
      .getByRole("textbox")
      .fill("Ask about portability");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Save" })
      .click();
    await page.evaluate(() => {
      const text = document
        .evaluate("//p[contains(., 'Inline math')]", document)
        .iterateNext().firstChild;
      text.parentElement.scrollIntoView({ block: "center" });
      getSelection().setBaseAndExtent(text, 0, text, 11);
    });
    await page
      .getByRole("toolbar", { name: "Selected text" })
      .getByRole("button", { name: "Highlight" })
      .click();
    await until(
      async () =>
        (await ada.do("note.list", "--course", "feature-showcase")).length ===
        2,
      "notes are missing",
    );
    equal((await ada.do("bookmark.list")).length, 1, "bookmarks");
    await ada.do(
      "bookmark.add",
      "--course",
      "feature-showcase",
      "--lesson",
      "features",
      "--activity",
      "rich-content",
    );
    await page
      .locator('.activity-tools .bookmark-button[aria-pressed="true"]')
      .waitFor(); // it arrives by itself
    await go("/saved");
    await page.getByText("Ask about portability").waitFor();
    await browser.shot(page, "saved");
  });

  await step("search everything and one course", async () => {
    await go("/search?q=portable");
    await page.locator("mark").first().waitFor();
    const hits = await ada.do(
      "search",
      "--query",
      "portable",
      "--course",
      "feature-showcase",
    );
    assert(hits.length, "sol do theoria.search found nothing");
    await openLesson("feature-showcase", "features");
    await page.locator(".course-search input").fill("portable");
    await page.locator(".course-search-results button").first().waitFor();
  });

  await step("study mode and the keyboard", async () => {
    await openLesson("feature-showcase", "features");
    await page.locator("body").press("f");
    await page.locator("html[data-study-mode]").waitFor();
    assert(
      !(await page.locator(".reader-course-nav").isVisible()),
      "the outline is still there",
    );
    await browser.shot(page, "study");
    await page.keyboard.press("Escape");
    await page.locator("html:not([data-study-mode])").waitFor();
    await page.locator("body").press("?");
    await page.getByRole("dialog").getByText("Next lesson").waitFor();
    await page.keyboard.press("Escape");
    if (real.length) {
      const key = (await keys()).find((item) => item !== "feature-showcase");
      const [first, second] = lessonsOf(await courseOf(key));
      await openLesson(key, first.id);
      await page.locator("body").press("n");
      await page.waitForURL(new RegExp(`/${second.id}$`));
      await page.goBack();
      await page.waitForURL(new RegExp(`/${first.id}$`));
    }
  });

  await step("hand in an assignment with a file and review it", async () => {
    await openLesson("feature-showcase", "features");
    const area = place(page, "features", "portability-assignment");
    await area
      .locator(".assignment-ui textarea")
      .fill("Two readers, one source.");
    await area.locator('input[type="file"]').setInputFiles({
      name: "answer.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("My file\n"),
    });
    await area.getByText("answer.txt").waitFor();
    await area.getByRole("button", { name: "Submit locally" }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      area.getByRole("link", { name: "answer.txt" }).click(),
    ]);
    equal(
      fs.readFileSync(await download.path(), "utf8"),
      "My file\n",
      "the file that came back",
    );
    const essay = place(page, "features", "portability-assignment", "essay");
    await essay
      .locator("textarea")
      .first()
      .fill(
        answers({ type: "essay", minimum_words: 40, minimum_sentences: 3 })[0],
      );
    await essay.getByRole("button", { name: "Submit response" }).click();
    await until(
      async () => (await ada.do("review.list", "--open")).length >= 1,
      "nothing waits for a review",
    );
    const open = await ada.do(
      "review.list",
      "--course",
      "feature-showcase",
      "--open",
    );
    // One in the page, one in sol do.
    await essay
      .locator(".reader-rubric input[type=radio]")
      .first()
      .check({ force: true });
    await until(
      async () =>
        (await ada.do("review.list", "--course", "feature-showcase", "--open"))
          .length ===
        open.length - 1,
      "the page's review did not arrive",
    );
    await ada.do(
      "review.save",
      "--course",
      "feature-showcase",
      "--lesson",
      "features",
      "--activity",
      "portability-assignment",
      "--args",
      JSON.stringify({
        levels: { concept: "developing" },
        note: "Add an example",
      }),
    );
    equal(
      (await ada.do("review.list", "--course", "feature-showcase", "--open"))
        .length,
      0,
      "open reviews",
    );
    // A controlled textarea's current value can differ from its initial text node.
    await until(
      () =>
        area
          .getByLabel("Note to yourself")
          .evaluateAll((notes) =>
            notes.some((note) => note.value === "Add an example"),
          ),
      "the assignment review from Sol did not reach the reader",
    );
  });

  await step("export is the same file, and imports again", async () => {
    for (const given of [showcaseZip, ...real]) {
      const row = (await ada.do("library")).find(
        (course) =>
          course.file === given.name ||
          (course.title.startsWith("MCF 1.1") && given === showcaseZip),
      );
      const key =
        row?.key ??
        (await ada.do("library")).find((course) =>
          given.name.startsWith(course.key.replace("spring-2027-", "")),
        )?.key;
      assert(key, `no course for ${given.name}`);
      const out = file(`out-${given.name}`);
      await ada.do("export", "--course", key, "--path", out);
      assert(
        fs.readFileSync(out).equals(given.buffer),
        `${given.name} by sol do is not the same file`,
      );
      await go(`/course/${key}`);
      await page.getByRole("button", { name: "More for this course" }).click();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page
          .getByRole("menuitemradio", { name: "Save the course file" })
          .click(),
      ]);
      assert(
        fs.readFileSync(await download.path()).equals(given.buffer),
        `${given.name} by the page is not the same file`,
      );
      equal(download.suggestedFilename(), given.name, "the file's name");
    }
    assert(
      /exists|there already/i.test(
        await ada.refuses(
          "export",
          "--course",
          "feature-showcase",
          "--path",
          file("out-showcase.mcf.zip"),
        ),
      ),
      "an export overwrote a file",
    );
    await go("/");
    await page.getByTestId("import-file").setInputFiles(showcaseZip);
    await page.getByText("You already have this one").waitFor();
    await page.keyboard.press("Escape");
    await ada.do("remove", "--course", "feature-showcase");
    await page
      .locator('[data-key="feature-showcase"]')
      .waitFor({ state: "detached" });
    await page
      .getByTestId("import-file")
      .setInputFiles(
        pick("again.mcf.zip", fs.readFileSync(file("out-showcase.mcf.zip"))),
      );
    await page.locator('[data-key="feature-showcase"]').waitFor();
    const back = await ada.do("progress", "--course", "feature-showcase");
    assert(back.percent > 0, "the records did not come back with the course");
  });

  await step(
    "update to a newer version and go back, progress kept",
    async () => {
      const before = await ada.do("progress", "--course", "feature-showcase");
      const next = changed(showcase, {
        "manifest.yaml": (text) =>
          text.replace(
            'version: "1.1.0"\nsubjects',
            'version: "1.2.0"\nsubjects',
          ),
        "chapters/showcase/lessons/features.mcf": (text) =>
          text.replace(
            "What is 1/2 as a percentage?",
            "What is one half as a percentage?",
          ),
      });
      await go("/");
      await page
        .getByTestId("import-file")
        .setInputFiles(pick("showcase-1.2.mcf.zip", zipSync(next)));
      const dialog = page.getByRole("dialog");
      await dialog.getByText("version 1.2.0").waitFor();
      await browser.shot(page, "update");
      await dialog.getByRole("button", { name: "Update" }).click();
      await until(
        async () =>
          (await ada.do("library")).find((c) => c.key === "feature-showcase")
            .version === "1.2.0",
        "not updated",
      );
      const after = await ada.do("progress", "--course", "feature-showcase");
      equal(after.percent, before.percent, "percent after the update");
      await openLesson("feature-showcase", "features");
      equal(
        await place(page, "features", "question-showcase", "mc")
          .locator("input:checked")
          .getAttribute("value"),
        "a",
        "the old answer",
      );
      await go("/course/feature-showcase");
      await menu("More for this course", /Go back a version/);
      await page.getByRole("button", { name: "Go back", exact: true }).click();
      await until(
        async () =>
          (await ada.do("library")).find((c) => c.key === "feature-showcase")
            .version === "1.1.0",
        "not rolled back",
      );
      const back = await ada.do("progress", "--course", "feature-showcase");
      equal(
        { ...back, studied_at: 0 },
        { ...before, studied_at: 0 },
        "progress after going back",
      );
    },
  );

  if (older.length)
    await step(
      `${older.length} real updates and rollbacks keep progress`,
      async () => {
        for (const old of older) {
          const latest = real.find((item) => item.name === old.name);
          const code = old.name.replace(".mcf.zip", "");
          const key = (await keys()).find((item) => item.endsWith(code));
          fs.writeFileSync(file(`old-${old.name}`), old.buffer);
          fs.writeFileSync(file(`new-${old.name}`), latest.buffer);
          const now = (await ada.do("library")).find(
            (c) => c.key === key,
          ).version;
          const progress = await ada.do("progress", "--course", key);
          await ada.do("import", "--path", file(`old-${old.name}`), "--update");
          const was = (await ada.do("library")).find((c) => c.key === key);
          assert(
            was.version !== now && was.started,
            `${key}: ${was.version} ${was.percent}`,
          );
          await ada.do("import", "--path", file(`new-${old.name}`), "--update");
          equal(
            { ...(await ada.do("progress", "--course", key)), studied_at: 0 },
            { ...progress, studied_at: 0 },
            `${key} after both updates`,
          );
          await ada.do("rollback", "--course", key);
          equal(
            (await ada.do("library")).find((c) => c.key === key).version,
            was.version,
            `${key} rolled back`,
          );
          await ada.do("rollback", "--course", key);
          const out = file(`back-${old.name}`);
          await ada.do("export", "--course", key, "--path", out);
          assert(
            fs.readFileSync(out).equals(latest.buffer),
            `${key} is not the newest file again`,
          );
        }
      },
    );

  await step("bad files change nothing", async () => {
    const before = await ada.do("library");
    const good = zipSync(showcase);
    const cut = good.slice(0, good.length / 2);
    const flipped = good.slice();
    for (let i = 200; i < 260; i++) flipped[i] ^= 0xff;
    const bad = {
      "cut.mcf.zip": cut,
      "flipped.mcf.zip": flipped,
      "newer.mcf.zip": zipSync(
        changed(showcase, {
          "manifest.yaml": (text) => text.replace('mcf: "1.1"', 'mcf: "9.0"'),
        }),
      ),
      "text.mcf.zip": new TextEncoder().encode("not an archive"),
      "empty.mcf.zip": zipSync({}),
      "escape.mcf.zip": zipSync({
        ...showcase,
        "../outside.txt": new Uint8Array([65]),
      }),
      "mistake.mcf.zip": zipSync(
        changed(showcase, {
          "chapters/showcase/lessons/features.mcf": (text) =>
            text.replace("answer: a\n", "answer: z\n"),
        }),
      ),
      "bomb.mcf.zip": zipSync(
        { ...showcase, "assets/zeros.bin": new Uint8Array(200 << 20) },
        { level: 9 },
      ),
    };
    await go("/");
    for (const [name, bytes] of Object.entries(bad)) {
      await page.getByTestId("import-file").setInputFiles(pick(name, bytes));
      const alert = page.getByRole("dialog").getByRole("alert");
      await alert.waitFor();
      const text = await alert.innerText();
      assert(
        text.length > 10 && !/internal|undefined|goroutine/.test(text),
        `${name}: ${text}`,
      );
      console.log(`     ${name}: ${text.split("\n")[0].slice(0, 110)}`);
      if (name === "mistake.mcf.zip") {
        await page
          .getByRole("dialog")
          .getByText("features.mcf")
          .first()
          .waitFor();
        await browser.shot(page, "mistakes");
      }
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      fs.writeFileSync(file(name), bytes);
      await ada.refuses("import", "--path", file(name));
    }
    equal((await ada.do("library")).length, before.length, "courses");
  });

  await step(
    "write a course in the studio, use it, and a copy of one",
    async () => {
      await go("/studio");
      await page.getByRole("button", { name: "New course" }).first().click();
      await page.getByRole("dialog").getByLabel("Title").fill("Knots");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Create" })
        .click();
      await page.waitForURL(/\/studio\/.+/);
      const panel = (name) =>
        page
          .locator(".creation-toolbar nav")
          .getByRole("button", { name, exact: true });
      await panel("Details").click();
      await page.getByLabel("Title", { exact: true }).fill("Knots and ropes");
      await panel("Source").click();
      await page.locator("#source-editor").waitFor();
      await browser.shot(page, "studio");
      await panel("Preview").click();
      await page.locator(".studio-preview .reader-lesson h1").waitFor();
      await panel("Use it").click();
      await browser.shot(page, "use-it");
      await page
        .getByRole("button", { name: /library/i })
        .first()
        .click();
      await until(
        async () =>
          (await ada.do("library")).some((c) => c.title === "Knots and ropes"),
        "the draft is not in the library",
      );
      const [draft] = await ada.do("draft.list");
      const shown = await ada.do("draft.show", "--draft", draft.id);
      const lesson = shown.files.find((item) =>
        item.path.endsWith(".mcf"),
      ).path;
      const text = (
        await ada.do("draft.show", "--draft", draft.id, "--file", lesson)
      ).text;
      await ada.do(
        "draft.write",
        "--args",
        JSON.stringify({
          draft: draft.id,
          file: lesson,
          text: text.replace(
            /:::mcf-end\s*$/,
            "A line from the terminal.\n\n:::mcf-end\n",
          ),
        }),
      );
      assert(
        (await ada.do("draft.validate", "--draft", draft.id)).valid,
        "the draft is not valid any more",
      );
      await ada.do(
        "draft.export",
        "--draft",
        draft.id,
        "--path",
        file("knots.mcf.zip"),
      );
      assert(
        Object.keys(
          unzipSync(new Uint8Array(fs.readFileSync(file("knots.mcf.zip")))),
        ).includes("manifest.yaml"),
        "not a package",
      );
      await go("/course/feature-showcase");
      await menu("More for this course", "Edit a copy in the studio");
      await page.waitForURL(/\/studio\/.+/);
      await page.locator(".creation-workspace").waitFor();
      // A file with a mistake opens as a draft that says where.
      await go("/studio");
      const mistake = changed(showcase, {
        "chapters/showcase/lessons/features.mcf": (all) =>
          all.replace("answer: a\n", "answer: z\n"),
      });
      await page
        .getByTestId("studio-file")
        .setInputFiles(pick("mistake.mcf.zip", zipSync(mistake)));
      await page.waitForURL(/\/studio\/.+/);
      await page.locator(".studio-diagnostic").first().waitFor();
      await browser.shot(page, "studio-mistake");
    },
  );

  await step("backup, delete everything, restore", async () => {
    const before = await ada.do("progress");
    const notes = await ada.do("note.list");
    await go("/settings");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: /Save a backup/ }).click(),
    ]);
    const backup = fs.readFileSync(await download.path());
    await ada.do("remove", "--course", "feature-showcase", "--records");
    await ada.do("import", "--path", file("out-showcase.mcf.zip"));
    equal(
      (await ada.do("progress", "--course", "feature-showcase")).percent,
      0,
      "percent without records",
    );
    await go("/settings");
    await page
      .getByTestId("restore-file")
      .setInputFiles(pick("records.zip", backup));
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Restore" })
      .click();
    await until(
      async () =>
        JSON.stringify(
          (await ada.do("progress"))
            .map((row) => [row.course, row.percent])
            .sort(),
        ) ===
        JSON.stringify(before.map((row) => [row.course, row.percent]).sort()),
      "progress is not what it was",
    );
    equal((await ada.do("note.list")).length, notes.length, "notes");
  });

  await step("on a phone: read, outline, back button", async () => {
    const phone = await browser.page("phone", PHONE);
    await phone.goto(url);
    await phone.locator('[data-key="feature-showcase"] a').first().click();
    await phone.locator(".reader-lesson h1").waitFor();
    await phone.locator(".reader-outline-toggle").click();
    await phone.locator(".reader-outline-nav.open").waitFor();
    await phone.locator(".reader-outline-toggle").click();
    const wide = await phone.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    equal(wide, 0, "pixels too wide");
    await phone.goBack();
    await phone.getByRole("heading", { name: "Library" }).waitFor();
    await phone.close();
  });
} finally {
  await browser.close();
  await stage.stop();
}
void wait;
void say;
process.exit(finish());
