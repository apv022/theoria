import { expect, test, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";

// MCF 1.2 in Creation Studio: figures, worked examples and the new question types.
const fixtureRoot = `${process.cwd()}/fixtures/local`;
const shots = process.env.SHOTS;
const shot = async (page: Page, name: string) => {
  if (shots)
    await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

const panel = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Creation Studio panels" })
    .getByRole("button", { name, exact: true });
const valid = (page: Page) =>
  expect(page.getByText("valid", { exact: true })).toBeVisible();

async function createLesson(page: Page) {
  await page.goto("/studio");
  await page.getByLabel("Package title").fill("Figures to try");
  await page.getByLabel("Package kind").selectOption("lesson");
  await page.getByRole("button", { name: "Create package" }).click();
  await valid(page);
}

async function upgrade(page: Page) {
  await panel(page, "figures").click();
  await page
    .getByRole("button", { name: "Use the 1.2 candidate for this draft" })
    .click();
  await expect(page.getByText(/MCF 1\.2 candidate/).first()).toBeVisible();
}

async function files(page: Page, button: string) {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  const path = await (await download).path();
  return Object.fromEntries(
    Object.entries(unzipSync(readFileSync(path))).map(([name, bytes]) => [
      name,
      strFromU8(bytes),
    ]),
  );
}
const all = (source: Record<string, string>) =>
  Object.values(source).join("\n");

test("a draft uses the 1.2 candidate only when its author chooses it", async ({
  page,
}) => {
  await createLesson(page);
  await panel(page, "questions").click();
  await expect(page.getByRole("button", { name: "+ numeric" })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ expression" })).toHaveCount(
    0,
  );
  await panel(page, "figures").click();
  await expect(page.getByText(/release candidate/)).toBeVisible();
  await shot(page, "studio-choice");
  expect((await files(page, "Export source"))["manifest.yaml"]).toMatch(
    /mcf: "?1\.1"?/,
  );
  await upgrade(page);
  await valid(page);
  expect((await files(page, "Export source"))["manifest.yaml"]).toMatch(
    /mcf: "?1\.2-rc\.1"?/,
  );
  await panel(page, "questions").click();
  await expect(page.getByRole("button", { name: "+ expression" })).toHaveCount(
    1,
  );
});

test("every template can be added, shows itself and is valid", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await createLesson(page);
  await upgrade(page);
  const templates = page.locator(".studio-gallery button");
  const count = 15;
  await expect(templates).toHaveCount(count);
  await shot(page, "studio-gallery");
  const tryout = page.getByRole("region", { name: "Try it" });
  for (let index = 0; index < count; index++) {
    if (index) await page.getByRole("button", { name: "Add a figure" }).click();
    const name = await templates.nth(index).locator("strong").innerText();
    await templates.nth(index).click();
    await expect(tryout.locator(".mcf-ui"), name).toBeVisible();
    await expect(
      tryout.locator(".mcf-notice:not([hidden]), .offline-limit"),
      name,
    ).toHaveCount(0);
    if (shots) {
      await page.waitForTimeout(400);
      await page.evaluate(() => scrollTo(0, 0));
      await tryout
        .locator(".reader-figure")
        .first()
        .screenshot({
          path: `${shots}/template-${String(index + 1).padStart(2, "0")}.png`,
        });
    }
  }
  await valid(page);
  await expect(page.locator(".studio-tabs button")).toHaveCount(15);
  expect(errors).toEqual([]);
});

test("a figure is edited in the form and as source, with problems where they are", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await createLesson(page);
  await upgrade(page);
  await page.getByRole("button", { name: /Function with sliders/ }).click();
  const form = page.getByRole("region", { name: /^Edit/ });
  const tryout = page.getByRole("region", { name: "Try it" });
  await expect(tryout.getByRole("slider").first()).toBeVisible();
  await valid(page);

  // A changed limit reaches the figure beside the form.
  const parameters = form.getByRole("group", { name: "Parameters" });
  await parameters.locator("summary").first().click();
  await parameters.getByLabel("Largest").first().fill("7");
  await expect(async () => {
    await tryout.getByRole("slider").first().press("End");
    await expect(tryout.getByRole("spinbutton").first()).toHaveValue("7", {
      timeout: 500,
    });
  }).toPass();
  await shot(page, "studio-form");

  // A mistake in an expression is shown at its field and at its line.
  const views = form.getByRole("group", { name: "Views" });
  await views.locator("summary").first().click();
  const marks = views.getByRole("group", { name: "Marks" });
  await marks.locator("summary").first().click();
  const expression = marks.getByLabel("y =", { exact: false }).first();
  const good = await expression.inputValue();
  await expression.fill("a*x +* 1");
  await expect(expression).toHaveAttribute("aria-invalid", "true");
  await form.getByRole("button", { name: "Source" }).click();
  const source = form.getByLabel("Source (YAML)");
  const problem = form.locator(".studio-problems li").first();
  await expect(problem).toContainText("does not fit here");
  await problem.getByRole("button").click();
  expect(
    await source.evaluate((area: HTMLTextAreaElement) =>
      area.value.slice(area.selectionStart, area.selectionEnd),
    ),
  ).toContain("a*x +* 1");
  await shot(page, "studio-source");
  await source.fill((await source.inputValue()).replace("a*x +* 1", good));
  await expect(form.locator(".studio-problems")).toHaveCount(0);
  await valid(page);

  // Broken YAML keeps the last version, and says where it breaks.
  const text = await source.inputValue();
  await source.fill(`${text}\nviews: [`);
  await expect(form.locator(".studio-problems")).toContainText(
    `Line ${text.split("\n").length + 1}`,
  );
  await expect(tryout.locator(".mcf-ui")).toBeVisible();
  await source.fill(text);

  // The description is required.
  await form.getByRole("button", { name: "Form" }).click();
  const description = form.getByLabel("Description (required)");
  const words = await description.inputValue();
  await description.fill("");
  await expect(description).toHaveAttribute("aria-invalid", "true");
  await description.fill(`${words} It turns red.`);
  await valid(page);
  const id = form.getByLabel("Id", { exact: true }).first();
  await id.fill("my-curve");
  await id.press("Tab");
  await valid(page);

  // It survives a reload, and the export holds it.
  await expect(page.getByText("Saved locally")).toBeVisible();
  await page.reload();
  await expect(form.getByLabel("Description (required)")).toHaveValue(
    `${words} It turns red.`,
  );
  const exported = all(await files(page, "Export source"));
  expect(exported).toContain("```mcf-figure\nid: my-curve\n");
  expect(exported).toContain("It turns red.");
});

test("worked examples and the new questions are written with forms, tried out and exported", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await createLesson(page);
  await panel(page, "content").click();
  await page.getByRole("button", { name: "+ practice" }).click();
  await upgrade(page);
  await page.getByRole("button", { name: /Function with sliders/ }).click();
  await valid(page);

  await page.getByRole("button", { name: "Add a worked example" }).click();
  const form = page.getByRole("region", { name: /^Edit/ });
  const tryout = page.getByRole("region", { name: "Try it" });
  await form.getByLabel("Title", { exact: true }).first().fill("Solve it");
  const steps = form.getByRole("group", { name: "Steps" });
  await steps.locator("summary").first().click();
  await steps.getByLabel("Type").first().selectOption("expression");
  await valid(page);
  await expect(tryout.getByText("Solve it")).toBeVisible();
  await expect(tryout.getByRole("textbox").first()).toBeVisible();
  await shot(page, "studio-steps");

  await panel(page, "questions").click();
  for (const type of [
    "expression",
    "matrix",
    "manipulative",
    "observation",
    "code",
  ]) {
    await page.getByRole("button", { name: `+ ${type}`, exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "Type", exact: true }),
    ).toHaveValue(type);
    await valid(page);
    const question = page.locator("details.studio-tryout");
    if ((await question.getAttribute("open")) === null)
      await question.locator("> summary").click();
    await expect(question.locator(".mcf-ui").first()).toBeVisible();
    await shot(page, `studio-question-${type}`);
  }

  // An answer and a typical error, written and tried.
  await page.getByRole("button", { name: "+ expression", exact: true }).click();
  await page.getByLabel("Answer", { exact: true }).fill("2*(x+1)");
  await page.getByRole("button", { name: "+ Add an error" }).click();
  const errors = page.getByRole("group", { name: "Typical errors" });
  await errors.getByLabel("The wrong answer").fill("2*x+1");
  await errors
    .getByLabel("What the learner reads")
    .fill("Multiply both terms.");
  await valid(page);
  const question = page.locator("details.studio-tryout");
  const answer = question.getByRole("textbox").first();
  await answer.fill("1+2x");
  await question.getByRole("button", { name: "Check answer" }).click();
  await expect(question.getByText("Multiply both terms.")).toBeVisible();
  await answer.fill("2x+2");
  await question.getByRole("button", { name: "Check answer" }).click();
  await expect(question.getByText(/^Correct/)).toBeVisible();

  // Out as it is, and as 1.1 with what that costs.
  const exported = all(await files(page, "Export source"));
  for (const part of ["mcf-steps", "type: manipulative", "2*(x+1)"])
    expect(exported).toContain(part);
  await page.getByRole("button", { name: "Export as MCF 1.1" }).click();
  const report = page.getByRole("region", { name: "Export as MCF 1.1" });
  await expect(report.locator("tbody tr").first()).toBeVisible();
  await expect(report).toContainText("manipulative");
  await shot(page, "studio-older");
  const older = await files(page, "Save the 1.1 version");
  expect(older["manifest.yaml"]).toMatch(/mcf: "?1\.1"?/);
  expect(all(older)).not.toMatch(/```mcf-(figure|steps)/);
  await expect(page.getByText(/MCF 1\.2 candidate/).first()).toBeVisible();
});

test("the showcase course goes through the forms without a loss", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/studio");
  await page
    .locator('input[type="file"][accept*=".zip"]')
    .setInputFiles(`${fixtureRoot}/interactive-showcase.mcf.zip`);
  await page.getByRole("link", { name: "Open draft" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Enable visual editing" }).click();
  await valid(page);
  await panel(page, "figures").click();
  const tryout = page.getByRole("region", { name: "Try it" });
  const lessons = page
    .getByRole("navigation", { name: "Package content tree" })
    .locator("div > button:first-child");
  await expect(lessons).toHaveCount(16);
  for (let index = 0; index < 16; index += 3) {
    await lessons.nth(index).click();
    await panel(page, "figures").click();
    const tabs = page.locator(".studio-tabs button");
    for (let at = 0; at < (await tabs.count()); at++) {
      await tabs.nth(at).click();
      await expect(tryout.locator(".mcf-ui").first()).toBeVisible();
      await expect(page.locator(".studio-problems")).toHaveCount(0);
    }
  }
  await expect(
    page.getByText("Problems in the course are listed here after a check."),
  ).toBeVisible();
});

test("the figure editor fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createLesson(page);
  await upgrade(page);
  await page.getByRole("button", { name: /Mass on a spring/ }).click();
  await expect(
    page.getByRole("region", { name: "Try it" }).locator(".mcf-ui"),
  ).toBeVisible();
  await valid(page);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await shot(page, "studio-phone");
});
