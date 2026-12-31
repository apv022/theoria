import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { zipSync } from "fflate";

const encoder = new TextEncoder();
const fence = "```";

const question = (...lines: string[]) =>
  [`${fence}mcf-question`, ...lines, fence, ""].join("\n");

const activity = (header: string[], ...body: string[]) =>
  [":::mcf-activity", ...header, ":::", "", ...body, ":::mcf-end", ""].join(
    "\n",
  );

const lesson = (id: string, title: string, ...activities: string[]) =>
  ["---", `id: ${id}`, `title: "${title}"`, "---", "", ...activities].join(
    "\n",
  );

const first = (answer: string) =>
  lesson(
    "one",
    "Motion",
    activity(
      ["type: practice", "id: warm-up", 'title: "Warm-up"'],
      "Read this first.",
      "",
      question(
        "id: vector",
        "type: multiple_choice",
        'prompt: "Which one is a vector?"',
        'options: [{id: speed, text: "Speed", feedback: "Speed has no direction."}, {id: velocity, text: "Velocity", feedback: "Right."}]',
        `answer: ${answer}`,
        'explanation: "A vector has a direction."',
      ),
      "Read this between the questions.",
      "",
      question(
        "id: pairs",
        "type: matching",
        'prompt: "Match them."',
        'premises: [{id: p1, text: "Metre"}, {id: p2, text: "Second"}]',
        'responses: [{id: r1, text: "Length"}, {id: r2, text: "Time"}]',
        "answer: {p1: r1, p2: r2}",
      ),
      question(
        "id: steps",
        "type: ordering",
        'prompt: "Order them."',
        'items: [{id: a, text: "Alpha"}, {id: b, text: "Beta"}, {id: c, text: "Gamma"}]',
        "answer: [a, b, c]",
      ),
      "Read this last. $$\\int_0^\\infty \\frac{x^{s-1}}{e^x-1}\\,dx = \\Gamma(s)\\zeta(s) = \\left(\\sum_{n=1}^{\\infty}\\frac{1}{n^s}\\right)\\int_0^{\\infty}t^{s-1}e^{-t}\\,dt$$",
      "",
      "| $|x|$ | A long heading | Another long heading | Yet another heading |",
      "|---|---|---|---|",
      "| $1$ | $\\frac{1}{2}$ | words that take room | more words that take room |",
      "",
    ),
    activity(
      ["type: assessment", "id: exam", 'title: "Exam"', "passing_score: 0.6"],
      question(
        "id: truth",
        "type: true_false",
        'prompt: "Water is wet."',
        "answer: true",
      ),
      question(
        "id: essay",
        "type: essay",
        'prompt: "Explain why."',
        "rubric: reasoning",
        "points: 2",
      ),
    ),
    activity(
      [
        "type: assignment",
        "id: report",
        'title: "Report"',
        "rubric: reasoning",
        "submission: {modes: [text, file]}",
      ],
      "Write a report.",
      "",
    ),
  );

const course = (version: string, answer = "velocity") =>
  Buffer.from(
    zipSync(
      {
        "manifest.yaml": encoder.encode(
          [
            'mcf: "1.1"',
            "kind: course",
            "id: org.example.motion",
            'title: "Motion course"',
            "language: en",
            `version: "${version}"`,
            "rubrics:",
            "  - id: reasoning",
            '    title: "Reasoning"',
            "    criteria:",
            "      - id: clear",
            '        description: "The reason is clear."',
            "        levels:",
            '          - {id: full, description: "Very clear", points: 4}',
            '          - {id: half, description: "Partly clear", points: 2}',
            '          - {id: none, description: "Not clear", points: 0}',
            "chapters: [{source: chapters/c}]",
            "",
          ].join("\n"),
        ),
        "chapters/c/chapter.yaml": encoder.encode(
          'id: c\ntitle: "Mechanics"\nlessons: [lessons/one.mcf, lessons/two.mcf]\n',
        ),
        "chapters/c/lessons/one.mcf": encoder.encode(first(answer)),
        "chapters/c/lessons/two.mcf": encoder.encode(
          lesson(
            "two",
            "Energy",
            activity(
              ["type: notes", "id: text", 'title: "Kinetic energy"'],
              "Joule measured the équivalent of heat. Back to [motion](one.mcf).",
              "",
            ),
          ),
        ),
      },
      // The same course file every time, so that a copy is recognized.
      { mtime: new Date("2026-01-01T00:00:00Z") },
    ),
  );

async function add(page: Page, version = "1.0.0", answer?: string) {
  await page.goto("/library");
  await page.getByLabel("Import course file").setInputFiles({
    name: `motion-${version}.mcf.zip`,
    mimeType: "application/zip",
    buffer: course(version, answer),
  });
  await expect(page.getByText("was added to this browser")).toBeVisible();
}

async function open(page: Page) {
  await add(page);
  await page.getByRole("link", { name: "Start learning" }).click();
  await expect(
    page.getByRole("heading", { name: "Motion", exact: true }),
  ).toBeVisible();
}

const place = (page: Page, id: string) =>
  page.locator(`[id="place-one:warm-up:${id}"]`);

test("questions stand between the paragraphs where they were written", async ({
  page,
}) => {
  await open(page);
  const text = await page.locator('[id="place-one:warm-up"]').innerText();
  const order = [
    "Read this first.",
    "Which one is a vector?",
    "Read this between the questions.",
    "Match them.",
    "Order them.",
    "Read this last.",
  ].map((part) => text.indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

test("a verdict disappears with the answer it was about", async ({ page }) => {
  await open(page);
  const vector = place(page, "vector");
  await vector.getByRole("button", { name: "Check answer" }).click();
  await expect(vector.getByText("Add a response first.")).toBeVisible();
  await expect(vector.getByText("A vector has a direction.")).toHaveCount(0);
  await vector.getByLabel("Speed").check();
  await vector.getByRole("button", { name: "Check answer" }).click();
  await expect(vector.getByText("Not quite. Try again.")).toBeVisible();
  await expect(vector.getByText("Speed has no direction.")).toBeVisible();
  // The explanation would give the answer away, so it waits to be asked for.
  await expect(vector.getByText("A vector has a direction.")).toHaveCount(0);
  await vector.getByLabel("Velocity").check();
  await expect(vector.getByText("Not quite. Try again.")).toHaveCount(0);
  await expect(vector.getByText("Right.")).toHaveCount(0);
  await vector.getByRole("button", { name: "Check answer" }).click();
  await expect(vector.getByText("Correct — nicely done.")).toBeVisible();
  await expect(vector.getByText("A vector has a direction.")).toBeVisible();
  await page.reload();
  await expect(vector.getByText("Correct — nicely done.")).toBeVisible();
});

test("a full matching answer can still be corrected", async ({ page }) => {
  await open(page);
  const pairs = place(page, "pairs");
  const metre = pairs.getByRole("group", { name: "Metre" });
  const second = pairs.getByRole("group", { name: "Second" });
  await metre.getByLabel(/^Time/).check();
  await second.getByLabel(/^Length/).check();
  await metre.getByLabel(/^Length/).check();
  await expect(second.locator("input:checked")).toHaveCount(0);
  await second.getByLabel(/^Time/).check();
  await pairs.getByRole("button", { name: "Check answer" }).click();
  await expect(pairs.getByText("Correct — nicely done.")).toBeVisible();
});

test("ordering works from the keyboard without losing the place", async ({
  page,
}) => {
  await open(page);
  const steps = place(page, "steps");
  const items = steps.locator(".ordering-control li");
  const before = await items.allInnerTexts();
  await steps.getByRole("button", { name: "Move item 1 down" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    steps.getByRole("button", { name: "Move item 2 down" }),
  ).toBeFocused();
  await expect(steps.getByText("Moved to place 2 of 3.")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(
    steps.getByRole("button", { name: "Move item 3 up" }),
  ).toBeFocused();
  const after = await items.allInnerTexts();
  expect(after).toEqual([before[1], before[2], before[0]]);
});

test("an assessment names open questions and counts the learner's own review", async ({
  page,
}) => {
  await open(page);
  const exam = page.locator('[id="place-one:exam"]');
  await exam.getByRole("button", { name: "Submit assessment" }).click();
  await expect(exam.getByText("Still to answer: question 1, 2.")).toBeVisible();
  await expect(page.locator('[id="place-one:exam:truth"]')).toBeFocused();
  await exam.getByLabel("True").check();
  await exam.getByLabel("Essay response").fill("Because it is.");
  await expect(exam.getByRole("radio", { name: /clear/ })).toHaveCount(0);
  await exam.getByRole("button", { name: "Submit assessment" }).click();
  await expect(
    exam.getByText("Provisional automatic score: 100%. Manual review pending."),
  ).toBeVisible();
  await exam.getByRole("radio", { name: /Partly clear/ }).check();
  await expect(exam.getByText("Your own review: 2 of 4 points.")).toBeVisible();
  await expect(
    exam.getByText("Score with your own review: 67%. Passed."),
  ).toBeVisible();
  await expect(
    exam.getByText(/never shown as a teacher’s grade/),
  ).toBeVisible();
  await page.reload();
  await expect(
    exam.getByText("Score with your own review: 67%. Passed."),
  ).toBeVisible();
});

test("assignment text survives leaving the lesson before it is submitted", async ({
  page,
}) => {
  await open(page);
  const report = page.locator('[id="place-one:report"]');
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(report.locator('input[type="file"]')).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBe(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await report.getByLabel("Text response").fill("A long draft.");
  await page.getByRole("link", { name: "Energy →" }).click();
  await expect(page).toHaveURL(/\/two$/);
  await expect(
    page.getByRole("heading", { name: "Energy", exact: true }),
  ).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/one$/);
  await expect(report.getByLabel("Text response")).toHaveValue("A long draft.");
  await page.reload();
  await expect(report.getByLabel("Text response")).toHaveValue("A long draft.");
  await report.getByRole("button", { name: "Submit locally" }).click();
  await expect(report.getByText(/Submitted locally\./)).toBeVisible();
  await report.getByRole("radio", { name: /Very clear/ }).check();
  await expect(
    report.getByText("Your own review: 4 of 4 points."),
  ).toBeVisible();
});

test("lessons change without opening the package again, and links between them work", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    (window as Window & { same?: boolean }).same = true;
  });
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/read/")) requests.push(request.url());
  });
  await page.getByRole("link", { name: "Energy →" }).click();
  await expect(page).toHaveTitle("Energy · Motion course · Theoria");
  await page.getByRole("link", { name: "motion", exact: true }).click();
  await expect(page).toHaveURL(/\/one$/);
  await expect(
    page.getByRole("heading", { name: "Motion", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => (window as Window & { same?: boolean }).same),
  ).toBe(true);
  expect(requests).toEqual([]);
});

test("search finds words across the course and opens the place", async ({
  page,
}) => {
  await open(page);
  const search = page.getByRole("searchbox", { name: "Search this course" });
  await search.fill("equivalent joule");
  await expect(page.getByText("1 result", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: /Kinetic energy/ }).click();
  await expect(page).toHaveURL(/\/two$/);
  await expect(page.locator('[id="place-two:text"]')).toBeFocused();
  await search.fill("nowhere to be found");
  await expect(
    page.getByText("Nothing in this course has all of these words."),
  ).toBeVisible();
});

test("bookmarks and study mode work on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  await page.getByRole("button", { name: "Bookmark Exam" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Bookmark Exam" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Course outline" }).click();
  await page.getByText("Bookmarks (1)").click();
  await page.locator(".course-bookmarks button").click();
  await expect(page.locator('[id="place-one:exam"]')).toBeFocused();
  await page.getByRole("button", { name: "Study mode" }).click();
  await expect(page.locator(".app-header")).toBeHidden();
  await expect(page.locator(".reader-course-nav")).toBeHidden();
  await page.getByRole("button", { name: "Leave study mode" }).click();
  await expect(page.locator(".app-header")).toBeVisible();
});

for (const width of [320, 390, 768])
  test(`long formulas and tables scroll inside their own box at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 740 });
    await open(page);
    await expect(page.locator(".katex-display")).toBeVisible();
    expect(
      await page.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      }),
    ).toBeLessThanOrEqual(0);
    if (width < 700)
      expect(
        await page
          .locator(".katex-display")
          .evaluate((box) => box.scrollWidth > box.clientWidth),
      ).toBe(true);
  });

test("a new version offers the answers of the old one, except to changed questions", async ({
  page,
}) => {
  await open(page);
  await place(page, "vector").getByLabel("Velocity").check();
  await place(page, "pairs")
    .getByRole("group", { name: "Metre" })
    .getByLabel(/^Length/)
    .check();
  await page.getByRole("link", { name: "Exit reader" }).click();
  await expect(page.locator(".library-card")).toBeVisible();
  // The new version has another answer to the first question.
  await add(page, "2.0.0", "speed");
  const card = page.locator(".library-card").filter({ hasText: "v2.0.0" });
  await expect(card).toContainText("Not started");
  await expect(card).toContainText("You have answers in version 1.0.0.");
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.dismiss();
  });
  await card.getByRole("button", { name: "Bring them over" }).click();
  await expect.poll(() => question).toContain("1 answer will stay behind");
  await expect(card).toContainText("Not started");
  page.once("dialog", (dialog) => void dialog.accept());
  await card.getByRole("button", { name: "Bring them over" }).click();
  await expect(
    page.getByText("1 answer from version 1.0.0 is now in version 2.0.0."),
  ).toBeVisible();
  await expect(card.locator(".library-carry")).toHaveCount(0);
  await card.getByRole("link", { name: "Continue learning" }).click();
  await expect(
    place(page, "pairs")
      .getByRole("group", { name: "Metre" })
      .getByLabel(/^Length/),
  ).toBeChecked();
  await expect(place(page, "vector").getByLabel("Velocity")).not.toBeChecked();
  await page.goto("/library");
  await page
    .locator(".library-card")
    .filter({ hasText: "v1.0.0" })
    .getByRole("link", { name: "Continue learning" })
    .click();
  await expect(place(page, "vector").getByLabel("Velocity")).toBeChecked();
});

test("several files are imported at once, damaged ones are named, and the library can be searched", async ({
  page,
}) => {
  await page.goto("/library");
  const file = (name: string, buffer: Buffer) => ({
    name,
    mimeType: "application/zip",
    buffer,
  });
  const cut = course("9.0.0");
  const flipped = Buffer.from(course("8.0.0"));
  flipped[200]! ^= 0xff;
  await page
    .getByLabel("Import course file")
    .setInputFiles([
      file("one.mcf.zip", course("1.0.0")),
      file("cut.mcf.zip", cut.subarray(0, cut.length / 2)),
      file("two.mcf.zip", course("2.0.0")),
      file("flipped.mcf.zip", flipped),
      file("three.mcf.zip", course("3.0.0")),
      file("four.mcf.zip", course("4.0.0")),
    ]);
  await expect(
    page.getByText("4 courses were added to this browser"),
  ).toBeVisible();
  const problems = page.locator(".storage-error");
  await expect(problems).toContainText("cut.mcf.zip is not a valid");
  await expect(problems).toContainText("flipped.mcf.zip is not a valid");
  await expect(page.locator(".library-card")).toHaveCount(4);
  await page.getByLabel("Search your library").fill("motion v3");
  await expect(page.locator(".library-card")).toHaveCount(1);
  await expect(page.getByText("1 of 4 courses")).toBeVisible();
  await page.getByLabel("Search your library").fill("chemistry");
  await expect(
    page.getByText("No course in your library has these words."),
  ).toBeVisible();
});

test("learning data can be saved to a file and brought back", async ({
  page,
  browser,
}) => {
  await open(page);
  await place(page, "vector").getByLabel("Velocity").check();
  await page.getByRole("link", { name: "Exit reader" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Back up learning data" }).click();
  const path = await (await download).path();
  expect(readFileSync(path, "utf8")).toContain("theoria-learning-backup");

  const context = await browser.newContext({
    baseURL: "http://127.0.0.1:3000",
  });
  const other = await context.newPage();
  await add(other);
  await other.getByLabel("Restore a backup").setInputFiles({
    name: "wrong.json",
    mimeType: "application/json",
    buffer: Buffer.from("{}"),
  });
  await expect(
    other.getByText("This file is not a Theoria learning backup."),
  ).toBeVisible();
  await other.getByLabel("Restore a backup").setInputFiles(path);
  await expect(
    other.getByText("Restored the learning data of 1 course."),
  ).toBeVisible();
  await other.getByRole("link", { name: "Continue learning" }).click();
  await expect(place(other, "vector").getByLabel("Velocity")).toBeChecked();
  await context.close();
});

test("the reader says so when answers can't be saved, and saves them later", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    Object.assign(window, {
      freeSpace: () => {
        IDBObjectStore.prototype.put = put;
      },
    });
    IDBObjectStore.prototype.put = function () {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await place(page, "vector").getByLabel("Velocity").check();
  const alert = page.locator(".reader-unsaved");
  await expect(alert).toContainText("no space left");
  await page.evaluate(() =>
    (window as Window & { freeSpace?: () => void }).freeSpace?.(),
  );
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(alert).toHaveCount(0);
  await page.reload();
  await expect(place(page, "vector").getByLabel("Velocity")).toBeChecked();
});

test("a second tab doesn't overwrite answers from the first", async ({
  page,
  context,
}) => {
  await open(page);
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(place(second, "vector")).toBeVisible();
  await place(page, "vector").getByLabel("Velocity").check();
  await second.bringToFront();
  await second.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(place(second, "vector").getByLabel("Velocity")).toBeChecked();
  await place(second, "pairs")
    .getByRole("group", { name: "Metre" })
    .getByLabel(/^Length/)
    .check();
  await second.reload();
  await expect(place(second, "vector").getByLabel("Velocity")).toBeChecked();
});

test("two windows side by side both keep their answers", async ({
  page,
  context,
}) => {
  await open(page);
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(place(second, "vector")).toBeVisible();
  // Neither window gets a focus event between these answers.
  await place(page, "vector").getByLabel("Velocity").check();
  await expect(
    place(second, "vector").getByLabel("Velocity"),
  ).not.toBeChecked();
  const pair = (from: Page) =>
    place(from, "pairs")
      .getByRole("group", { name: "Metre" })
      .getByLabel(/^Length/);
  await pair(second).check();
  await expect(place(second, "vector").getByLabel("Velocity")).toBeChecked();
  await second
    .locator('[id="place-one:exam:truth"]')
    .getByLabel("True")
    .check();
  await page.reload();
  await expect(place(page, "vector").getByLabel("Velocity")).toBeChecked();
  await expect(pair(page)).toBeChecked();
  await expect(
    page.locator('[id="place-one:exam:truth"]').getByLabel("True"),
  ).toBeChecked();
});

test("restarting a course in another tab isn't undone by the open reader", async ({
  page,
  context,
}) => {
  await open(page);
  await place(page, "vector").getByLabel("Velocity").check();
  const library = await context.newPage();
  await library.goto("/library");
  library.on("dialog", (dialog) => void dialog.accept());
  await library.getByText("Package actions").click();
  await library.getByRole("button", { name: "Restart progress" }).click();
  await expect(library.getByText("Not started")).toBeVisible();
  await page.bringToFront();
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await expect(place(page, "vector").getByLabel("Velocity")).not.toBeChecked();
});

test("lesson map moves keyboard focus and filters keep saved work", async ({
  page,
}) => {
  await open(page);
  const map = page.locator(".lesson-map");
  const summary = map.locator("summary");
  await summary.press("Enter");
  const exam = map.getByRole("button", { name: /Exam/ });
  await exam.press("Escape");
  await expect(summary).toBeFocused();
  await summary.press("Enter");
  await exam.press("Enter");
  await expect(page.locator('[id="place-one:exam"]')).toBeFocused();
  await add(page, "2.0.0");
  const filters = page.getByRole("group", { name: "Filter courses" });
  await filters.getByRole("button", { name: "In progress" }).click();
  await expect(page.locator(".library-card")).toHaveCount(1);
  await expect(page.locator(".library-card")).toContainText("v1.0.0");
  await filters.getByRole("button", { name: "Not started" }).click();
  await expect(page.locator(".library-card")).toContainText("v2.0.0");
});
