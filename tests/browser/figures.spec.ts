import { expect, test, type Locator, type Page } from "@playwright/test";

// MCF 1.2 in the reader: figures, worked examples and the new question types.
const fixtureRoot = `${process.cwd()}/fixtures/local`;
const shots = process.env.SHOTS;

async function open(page: Page, name: string, lesson?: string) {
  await page.goto("/library");
  await page
    .getByLabel("Import course file")
    .setInputFiles(`${fixtureRoot}/${name}.mcf.zip`);
  await page.getByRole("link", { name: "Start learning" }).click();
  await expect(page.locator(".reader-lesson h1")).toBeVisible();
  if (lesson)
    await page.goto(
      page
        .url()
        .replace(/(\/read\/[^/]+).*/, `$1/${encodeURIComponent(lesson)}`),
    );
}

/** What is wrong with the lesson on the page. */
const audit = () => {
  const root = document.querySelector(".reader-lesson")!;
  const found: string[] = [];
  const width = document.documentElement.clientWidth;
  const over = document.documentElement.scrollWidth - width;
  if (over > 0) found.push(`${over} px wider than the window`);
  for (const item of root.querySelectorAll(
    ".mcf-notice:not([hidden]), .offline-limit, .math-error, .katex-error",
  ))
    if (item.getClientRects().length) found.push(`notice: ${item.textContent}`);
  const raw = /\$(?!\d)|\*\*|\]\(|```|MCFPART|NaN/;
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const { data, parentElement } = texts.currentNode as Text;
    if (
      !parentElement!.closest(".katex, code, pre, textarea") &&
      raw.test(data)
    )
      found.push(`text ${data.trim().slice(0, 100)}`);
  }
  for (const item of root.querySelectorAll(
    ".mcf-ui, .mcf-panel, .mcf-control, .mcf-svg, button, input, label, p",
  )) {
    const box = item.getBoundingClientRect();
    if (!box.width || box.right <= width + 1) continue;
    let up: Element | null = item;
    while (up && !["auto", "scroll"].includes(getComputedStyle(up).overflowX))
      up = up.parentElement;
    if (!up)
      found.push(`${item.className || item.tagName} reaches ${box.right}`);
  }
  return found;
};

for (const [name, width, height] of [
  ["phone", 390, 844],
  ["desk", 1280, 860],
] as const)
  for (const theme of ["light", "dark"] as const)
    test(`every lesson of the showcase works on a ${name} in ${theme}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme: theme,
        ...(name === "phone" ? { isMobile: true, hasTouch: true } : {}),
      });
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      await open(page, "interactive-showcase");
      let figures = 0;
      for (let index = 0; ; index++) {
        const title = await page.locator(".reader-lesson h1").textContent();
        const placed = page.locator(".reader-activity > .reader-figure");
        const count = await placed.count();
        expect(count, title!).toBeGreaterThan(0);
        for (let at = 0; at < count; at++)
          await expect(
            placed.nth(at).locator(".mcf-ui.mcf-figure, .mcf-ui.mcf-steps"),
          ).toBeVisible();
        figures += await page.locator(".mcf-ui.mcf-figure").count();
        await expect(page.locator(".static-figure")).toHaveCount(0);
        for (const problem of await page.evaluate(audit))
          problems.push(`${title}: ${problem}`);
        if (shots)
          await page.screenshot({
            path: `${shots}/hosted-${name}-${theme}-${String(index + 1).padStart(2, "0")}.png`,
            fullPage: true,
          });
        const next = page.locator(".reader-lesson-nav [rel=next]");
        if (!(await next.count())) {
          expect(index).toBe(15);
          break;
        }
        await next.click();
        await expect(page.locator(".reader-lesson h1")).not.toHaveText(title!);
      }
      expect(figures).toBeGreaterThan(20);
      expect(problems).toEqual([]);
      await context.close();
    });

const question = (page: Page, activity: string, id: string): Locator =>
  page.locator(`[id="place-new-questions:${activity}:${id}"]`);

test("the new question types are answered, judged, kept and restored", async ({
  page,
}) => {
  await open(page, "new-questions-1.2");
  const verdict = (box: Locator) => box.locator(".question-verdict");

  // Set in the figure beside the question; what is still open is said.
  const fit = question(page, "try", "fit");
  const figure = page.locator('[id="figure-new-questions:line"]');
  await fit.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(fit)).toContainText("Change something in the figure");
  const slope = figure.getByRole("spinbutton", { name: /Slope/ });
  await slope.fill("2");
  await slope.press("Enter");
  await fit.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(fit)).toContainText("Partly right: 1 of 2 points");
  await expect(verdict(fit)).toContainText("Look at the height");
  const height = figure.getByRole("spinbutton", { name: /Height/ });
  await height.fill("0");
  await height.press("Enter");
  await fit.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(fit)).toContainText("Correct");

  const derivative = question(page, "try", "derivative");
  const formula = derivative.locator(".mcf-input input");
  await formula.fill("2x");
  await derivative.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(derivative)).toContainText("The derivative of");
  // Something unreadable is no attempt and gets no verdict.
  await formula.fill("2*(x +");
  await derivative.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(derivative)).not.toContainText("Not quite");
  await formula.fill("3 + 2x");
  await derivative.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(derivative)).toContainText("Correct");

  const inverse = question(page, "try", "inverse");
  for (const [index, entry] of ["1/2", "0", "0", "0.25"].entries())
    await inverse.locator(".mcf-input input").nth(index).fill(entry);
  await inverse.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(inverse)).toContainText("Correct");

  const weight = question(page, "try", "weight");
  await weight.locator("input").fill("9.81");
  await weight.getByRole("button", { name: "Check answer" }).click();
  await expect(verdict(weight)).toContainText("That is the acceleration.");

  // In another activity the question has its own copy of the figure.
  const table = question(page, "record", "table");
  await table
    .getByRole("button", { name: "Record the current values" })
    .click();
  await table.getByRole("button", { name: "Check completion" }).click();
  await expect(verdict(table)).toContainText("at least 2 complete rows");
  await table
    .getByRole("button", { name: "Record the current values" })
    .click();
  for (const row of [0, 1])
    await table
      .locator("tbody tr")
      .nth(row)
      .locator("input")
      .last()
      .fill("low");
  await table.getByRole("button", { name: "Check completion" }).click();
  await expect(verdict(table)).toContainText("Completion requirements met");

  const code = question(page, "record", "double");
  await code.getByRole("button", { name: "Check completion" }).click();
  await expect(verdict(code)).toContainText("Change the given code first");
  await code.locator("textarea").fill("def double(x):\n    return x + x\n");
  await code.getByRole("button", { name: "Check completion" }).click();
  await expect(verdict(code)).toContainText("Completion requirements met");
  await expect(code.getByText("return 2 * x")).toBeVisible();

  const exam = question(page, "exam", "exam-fit");
  const down = exam.getByRole("spinbutton", { name: /Slope/ });
  await down.fill("-1.5");
  await down.press("Enter");
  await question(page, "exam", "antiderivative")
    .locator(".mcf-input input")
    .fill("sin(x) + C");
  await page.getByRole("button", { name: "Submit assessment" }).click();
  await expect(page.locator(".assessment-result")).toContainText(
    "Submitted score: 100%. Passed.",
  );

  await page.waitForTimeout(700);
  await page.reload();
  await expect(formula).toHaveValue("3 + 2x");
  await expect(verdict(derivative)).toContainText("Correct");
  await expect(inverse.locator(".mcf-input input").nth(3)).toHaveValue("0.25");
  await expect(slope).toHaveValue("2");
  await expect(down).toHaveValue("-1.5");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(code.locator("textarea")).toHaveValue(/return x \+ x/);
  await expect(page.locator(".assessment-result")).toContainText("Passed.");
});

test("a worked example opens step by step, asks, and shows itself in the figure", async ({
  page,
}) => {
  await open(page, "new-questions-1.2");
  const steps = page.locator(".mcf-ui.mcf-steps");
  await expect(steps.getByText("From", { exact: false }).first()).toBeVisible();
  await expect(steps.getByText("So the line is")).toBeHidden();
  const check = steps.locator(".reader-question");
  await check.locator("input").fill("2");
  await check.getByRole("button", { name: "Check answer" }).click();
  await expect(check.locator(".question-verdict")).toContainText("Correct");
  await steps.getByRole("button", { name: "Show the next step" }).click();
  await expect(steps.getByText("So the line is")).toBeVisible();
  await steps.getByRole("button", { name: "Show this in the figure" }).click();
  const figure = page.locator('[id="figure-new-questions:line"]');
  await expect(figure.getByRole("spinbutton", { name: /Slope/ })).toHaveValue(
    "2",
  );
  await expect(figure).toBeInViewport();
  // The step was not an answer to the question that uses the same figure.
  await question(page, "try", "fit")
    .getByRole("button", { name: "Check answer" })
    .click();
  await expect(
    question(page, "try", "fit").locator(".question-verdict"),
  ).toContainText("Change something in the figure");
});

test("a slider, a point and the time of a run work by keyboard and by touch", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await open(page, "new-questions-1.2");
  const figure = page.locator('[id="figure-new-questions:line"]');
  const slider = figure.getByRole("slider", { name: /Slope/ }).first();
  const value = figure.getByRole("spinbutton", { name: /Slope/ });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(value).toHaveValue("1");
  const client = await context.newCDPSession(page);
  // Waits until the page has stopped moving; focus scrolls to the control.
  const settled = async (item: Locator) => {
    await item.scrollIntoViewIfNeeded();
    let box = (await item.boundingBox())!;
    await expect
      .poll(async () => {
        const last = box.y;
        await page.waitForTimeout(150);
        box = (await item.boundingBox())!;
        return box.y - last;
      })
      .toBe(0);
    return box;
  };
  const touch = async (type: string, x: number, y: number) => {
    await client.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
    await page.waitForTimeout(20);
  };
  const box = await settled(slider);
  const middle = box.y + box.height / 2;
  await touch("touchStart", box.x + box.width * 0.6, middle);
  for (const share of [0.7, 0.8, 0.9])
    await touch("touchMove", box.x + box.width * share, middle);
  await touch("touchEnd", box.x + box.width * 0.9, middle);
  await expect
    .poll(async () => Number(await value.inputValue()))
    .toBeGreaterThan(2.9);

  const point = figure
    .locator(".mcf-svg [role=slider], .mcf-svg [tabindex='0']")
    .first();
  const height = figure.getByRole("spinbutton", { name: /Height/ });
  await point.focus();
  await page.keyboard.press("ArrowUp");
  await expect(height).toHaveValue("1.5");
  // The figure's keys don't move the page to another lesson or part.
  await expect(point).toBeFocused();
  const place = await settled(point);
  const x = place.x + place.width / 2;
  const y = place.y + place.height / 2;
  await touch("touchStart", x, y);
  for (let step = 1; step <= 8; step++)
    await touch("touchMove", x, y - step * 8);
  await touch("touchEnd", x, y - 64);
  await expect
    .poll(async () => Number(await height.inputValue()))
    .toBeGreaterThan(2);

  await page.goto("/library");
  await page
    .getByLabel("Import course file")
    .setInputFiles(`${fixtureRoot}/interactive-showcase.mcf.zip`);
  await expect(
    page.getByRole("heading", { name: /Change One Thing/ }),
  ).toBeVisible();
  await page
    .locator("article, li, section")
    .filter({ has: page.getByRole("heading", { name: /Change One Thing/ }) })
    .last()
    .getByRole("link", { name: "Start learning" })
    .click();
  await expect(page.locator(".reader-lesson h1")).toBeVisible();
  await page.goto(page.url().replace(/(\/read\/[^/]+).*/, "$1/damped-spring"));
  const spring = page.locator('[id="figure-damped-spring:spring"]');
  const time = spring.getByRole("slider", { name: "Time" });
  await time.focus();
  const before = await time.inputValue();
  await page.keyboard.press("PageDown");
  await expect(time).not.toHaveValue(before);
  await spring.getByRole("button", { name: "Play" }).click();
  const moving = await time.inputValue();
  await expect(time).not.toHaveValue(moving);
  await spring.getByRole("button", { name: "Pause" }).click();
  await context.close();
});

test("figures work without a network once the course was opened", async ({
  page,
  context,
}) => {
  await open(page, "standalone-lesson");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto("/library");
  await page
    .getByLabel("Import course file")
    .setInputFiles(`${fixtureRoot}/new-questions-1.2.mcf.zip`);
  await page
    .locator("article, li, section")
    .filter({ has: page.getByRole("heading", { name: "New question types" }) })
    .last()
    .getByRole("link", { name: "Start learning" })
    .click();
  await expect(page.locator(".mcf-ui.mcf-figure").first()).toBeVisible();
  await page.waitForTimeout(500);
  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.locator(".mcf-ui.mcf-figure").first()).toBeVisible();
    await expect(page.locator(".static-figure")).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
});

test("without the runtime a figure still says what it shows", async ({
  browser,
}) => {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const response = await route.fetch();
    if ((await response.text()).includes("mcf-step-controls"))
      await route.abort();
    else await route.fulfill({ response });
  });
  await open(page, "new-questions-1.2");
  await expect(
    page.getByText("Four measured points and a line").first(),
  ).toBeVisible();
  await expect(
    page.getByText("The best line rises by about 2").first(),
  ).toBeVisible();
  await expect(
    page.getByText("The interactive part could not be loaded").first(),
  ).toBeVisible();
  await expect(page.getByText("So the line is")).toBeVisible();
  await context.close();
});
