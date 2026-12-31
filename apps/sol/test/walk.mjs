// Opens every lesson of every course in COURSES at 390 and 1280 pixels, light and dark, and lists what is wrong with it:
// errors, pictures, formulas, links, Markdown or figures that didn't work, and anything wider than the window.
//   COURSES=/folder/with/*.mcf.zip   SHOTS=/folder   (default: the course in testdata and the two of MCF 1.2)
import fs from "node:fs";
import path from "node:path";
import { fixture, lessonsOf, testdata, zipSync } from "./course.mjs";
import { equal, startBrowser, startSols, steps, wait } from "./stage.mjs";

const stage = startSols();
const browser = await startBrowser();
const { step, finish } = steps(browser);

/** Runs in the page. */
const audit = async () => {
  const root = document.querySelector(".reader-lesson");
  // The runtime for figures comes when a lesson needs it.
  for (let tries = 0; tries < 200; tries++) {
    if (
      ![...root.querySelectorAll(".reader-figure, .reader-own-input")].some(
        (item) => !item.querySelector(".mcf-ui"),
      )
    )
      break;
    await new Promise((done) => setTimeout(done, 50));
  }
  const images = [...root.querySelectorAll(".reader-rich img")];
  for (const image of images) image.loading = "eager";
  await Promise.all(
    images.map((image) =>
      Promise.race([
        image.decode().catch(() => {}),
        new Promise((done) => setTimeout(done, 4000)),
      ]),
    ),
  );
  const found = [];
  for (const image of images) {
    if (!image.naturalWidth) found.push(`picture ${image.getAttribute("src")}`);
    if (!image.alt)
      found.push(`picture without a description ${image.getAttribute("src")}`);
  }
  for (const item of root.querySelectorAll(
    ".mcf-notice:not([hidden]), .offline-limit[role=note]",
  ))
    if (item.getClientRects().length)
      found.push(`notice ${item.textContent.slice(0, 100)}`);
  for (const item of root.querySelectorAll(
    '.katex-error, .math-error, .katex [style*="cc0000"]',
  ))
    found.push(`formula ${item.textContent.slice(0, 80)}`);
  for (const item of root.querySelectorAll(
    '.reader-rich a[href="#"], .reader-rich a:not([href])',
  ))
    found.push(`link ${item.textContent.slice(0, 80)}`);
  const raw =
    /\$(?!\d)|\*\*|\]\(|```|MCFMATH|MCFCODE|^\s*#{1,6} |\\(?:frac|text|sqrt|int|sum|cdot|times|left|right|vec|quad|\(|\[)|\basset:|&(?:amp|lt|gt|nbsp);|^\s*\|.*\|/;
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const { data, parentElement } = texts.currentNode;
    if (!parentElement.closest(".katex, code, pre, textarea") && raw.test(data))
      found.push(`text ${data.trim().slice(0, 100)}`);
  }
  const width = document.documentElement.clientWidth;
  const over = document.documentElement.scrollWidth - width;
  if (over > 0) found.push(`${over} px wider than the window`);
  for (const item of root.querySelectorAll(
    ".katex-display, pre, table, img, h1, h2, h3, p, li, button, input, label, .mcf-ui, .mcf-panel, .mcf-svg",
  )) {
    const box = item.getBoundingClientRect();
    if (!box.width || box.right <= width + 1) continue;
    let up = item;
    while (up && !["auto", "scroll"].includes(getComputedStyle(up).overflowX))
      up = up.parentElement;
    if (!up)
      found.push(
        `${item.tagName} reaches ${Math.round(box.right)}: ${item.textContent.slice(0, 50)}`,
      );
  }
  for (const item of root.querySelectorAll(
    "button:not(.mcf-ui *), a.button, .reader-option",
  )) {
    const box = item.getBoundingClientRect();
    if (box.height && box.height < 32)
      found.push(
        `small target ${item.textContent.slice(0, 40)} ${Math.round(box.height)}`,
      );
  }
  return {
    title: root.querySelector("h1").textContent,
    // Those of steps count for nothing and aren't in the list.
    questions: root.querySelectorAll(".reader-question:not(.mcf-step-check *)")
      .length,
    activities: root.querySelectorAll(".reader-activity").length,
    images: images.length,
    figures: root.querySelectorAll(".mcf-figure").length,
    found,
  };
};

try {
  const ada = await stage.device("Ada");
  await ada.install();
  const folder = process.env.COURSES;
  if (folder) {
    for (const name of fs.readdirSync(folder))
      if (name.endsWith(".mcf.zip"))
        await ada.do("import", "--path", path.join(folder, name));
  } else {
    for (const files of [
      testdata("feature-showcase"),
      fixture("interactive-showcase"),
      fixture("new-questions-1.2"),
    ]) {
      fs.writeFileSync(path.join(ada.dir, "course.mcf.zip"), zipSync(files));
      await ada.do("import", "--path", path.join(ada.dir, "course.mcf.zip"));
    }
  }
  const url = await ada.open();
  for (const { key } of await ada.do("library"))
    for (const [name, viewport, colorScheme] of [
      ["phone light", { width: 390, height: 844 }, "light"],
      ["phone dark", { width: 390, height: 844 }, "dark"],
      ["desk light", { width: 1280, height: 860 }, "light"],
      ["desk dark", { width: 1280, height: 860 }, "dark"],
    ])
      await step(`${key}, ${name}`, async () => {
        const page = await browser.page(name, {
          viewport,
          colorScheme,
          ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}),
        });
        await page.goto(url);
        const course = await page.evaluate(
          (id) => fetch(`/x/course/${id}`).then((answer) => answer.json()),
          key,
        );
        const lessons = lessonsOf(course);
        const wrong = [];
        const times = [];
        let images = 0;
        let figures = 0;
        let moved = 0;
        await page.goto(`${url}read/${key}/${lessons[0].id}`);
        for (const [index, lesson] of lessons.entries()) {
          if (index)
            times.push(
              await page.evaluate(async (title) => {
                const start = performance.now();
                document.querySelector(".reader-lesson-nav [rel=next]").click();
                while (
                  document.querySelector(".reader-lesson h1")?.textContent !==
                  title
                ) {
                  if (performance.now() - start > 15000)
                    throw new Error(`${title} did not open`);
                  await new Promise((done) => setTimeout(done, 5));
                }
                await new Promise((done) =>
                  requestAnimationFrame(() => setTimeout(done)),
                );
                return Math.round(performance.now() - start);
              }, lesson.title),
            );
          else await page.locator(".reader-lesson h1").waitFor();
          const seen = await page.evaluate(audit);
          images += seen.images;
          figures += seen.figures;
          if (process.env.SHOTS && seen.figures)
            await page.screenshot({
              path: path.join(
                process.env.SHOTS,
                `sol-${name.replace(" ", "-")}-${String(index + 1).padStart(2, "0")}-${lesson.id}.png`,
              ),
              fullPage: true,
            });
          // Each figure with a slider follows it.
          for (const figure of await page.locator(".mcf-figure").all()) {
            const slider = figure.getByRole("slider").first();
            if (!(await slider.count())) continue;
            const before = await figure.innerHTML();
            await slider.focus();
            for (const key of ["ArrowRight", "ArrowLeft", "ArrowLeft"]) {
              await page.keyboard.press(key);
              await wait(40);
              if ((await figure.innerHTML()) !== before) break;
            }
            if ((await figure.innerHTML()) === before)
              seen.found.push("a slider changes nothing");
            else moved++;
          }
          const asked = lesson.activities.reduce(
            (sum, activity) =>
              sum + (activity.question_pool_size ?? activity.questions.length),
            0,
          );
          if (seen.questions !== asked)
            seen.found.push(`${seen.questions} questions, not ${asked}`);
          if (seen.activities !== lesson.activities.length)
            seen.found.push(`${seen.activities} activities`);
          if (!page.url().endsWith(`/${lesson.id}`))
            seen.found.push(`address ${page.url()}`);
          for (const item of seen.found) wrong.push(`${lesson.id}: ${item}`);
        }
        times.sort((a, b) => a - b);
        console.log(
          `     ${lessons.length} lessons, ${images} pictures, ${figures} figures (${moved} moved by a slider), next lesson ${times[times.length >> 1] ?? "-"} ms (most ${times.at(-1) ?? "-"})`,
        );
        for (const item of wrong.slice(0, 15)) console.log(`     ${item}`);
        await page.context().close();
        equal(wrong.length, 0, "things wrong");
      });
} finally {
  await browser.close();
  await stage.stop();
}
process.exit(finish());
