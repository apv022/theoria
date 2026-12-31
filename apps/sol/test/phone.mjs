// The page as Sol's Android app shows it, on the desktop's Chromium: a touch screen, Android's name, the page of another
// device, and the space of the system bars handed over the way Sol does it. A real phone is not part of this.
import { answers, give, pick, place, testdata, zipSync } from "./course.mjs";
import {
  assert,
  deviceLabel,
  equal,
  PHONE,
  startBrowser,
  startSols,
  steps,
  until,
} from "./stage.mjs";

const stage = startSols();
const browser = await startBrowser();
const { step, finish } = steps(browser);
const key = "feature-showcase";
const android =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/BP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36";
const bars = { top: 48, bottom: 28 };
let phone, there;

/** What Sol's SolWeb.java does with the size of the system bars. */
const insets = ({ top, bottom }) => {
  document.documentElement.style.setProperty("--sol-inset-top", `${top}px`);
  document.documentElement.style.setProperty(
    "--sol-inset-bottom",
    `${bottom}px`,
  );
};
const boxes = () =>
  phone.evaluate(() => {
    const seen = [
      ...document.querySelectorAll(
        "a, button, input, select, textarea, h1, h2, p",
      ),
    ].filter(
      (item) =>
        !item.matches(".ui-skip, .sr-only") &&
        item.checkVisibility() &&
        item.getBoundingClientRect().width,
    );
    const at = seen.map((item) => item.getBoundingClientRect());
    const bar = document.querySelector(".ui-tabbar")?.getBoundingClientRect();
    return {
      first: Math.min(...at.map((box) => box.top + scrollY)),
      wide: document.documentElement.scrollWidth - innerWidth,
      bar: bar && {
        bottom: innerHeight - bar.bottom,
        links:
          innerHeight -
          Math.max(
            ...[...document.querySelectorAll(".ui-tabbar a > span")].map(
              (item) => item.getBoundingClientRect().bottom,
            ),
          ),
      },
      small: seen
        .filter((item) => /^(A|BUTTON|INPUT)$/.test(item.tagName))
        .filter((item) => {
          const box = item.getBoundingClientRect();
          return (
            Math.max(
              box.height,
              item.closest("label, li, .reader-option")?.getBoundingClientRect()
                .height ?? 0,
            ) < 32 && !item.closest("p, .reader-rich")
          );
        })
        .map(
          (item) =>
            `${item.tagName} ${item.textContent.slice(0, 30) || item.className}`,
        ),
    };
  });

try {
  await step(
    "Sol on a computer, and a second device that opens its page",
    async () => {
      const ada = await stage.device("Ada");
      const second = await stage.device("Phone", { join: ada });
      await ada.install();
      const own = new URL(await second.sol("open", "--print"));
      there = `http://theoria.${deviceLabel(await ada.id())}.paired-app.localhost:${own.port}/`;
      phone = await browser.page("phone", { ...PHONE, userAgent: android });
      await until(
        async () => (await phone.goto(there)).ok(),
        `${there} doesn't open`,
        30000,
      );
      await phone.evaluate(insets, bars);
      equal(
        await phone.locator('meta[name="sol-insets"]').getAttribute("content"),
        "css",
        "the promise to Sol",
      );
    },
  );

  await step("the file picker is not limited to one type", async () => {
    equal(
      await phone.getByTestId("import-file").getAttribute("accept"),
      null,
      "accept",
    );
    await phone
      .getByTestId("import-file")
      .setInputFiles(pick("course.mcf.zip", zipSync(testdata(key))));
    await phone.locator(`[data-key="${key}"]`).waitFor();
  });

  await step("every place keeps clear of the system bars", async () => {
    for (const where of [
      "",
      "search",
      "saved",
      "shared",
      "studio",
      "settings",
      `course/${key}`,
      `read/${key}/features`,
    ]) {
      await phone.goto(there + where);
      await phone.locator("main h1, .reader-lesson h1").first().waitFor();
      await phone.evaluate(insets, bars);
      const now = await boxes();
      assert(
        now.first >= bars.top,
        `/${where}: something at ${now.first} under the status bar`,
      );
      equal(now.wide, 0, `/${where}: pixels too wide`);
      if (!where.startsWith("read")) {
        equal(
          now.bar.bottom,
          0,
          `/${where}: the bar's colour reaches the edge`,
        );
        assert(
          now.bar.links >= bars.bottom,
          `/${where}: the bar's words are ${now.bar.links} from the edge`,
        );
      }
      equal(now.small, [], `/${where}: small targets`);
      await browser.shot(phone, `phone-${where.split("/")[0] || "library"}`);
    }
  });

  await step(
    "back closes a dialog, then the lesson, then the course",
    async () => {
      await phone.goto(there);
      await phone.locator(`[data-key="${key}"] a`).first().click();
      await phone.waitForURL(/\/(course|read)\//);
      const first = phone.url();
      if (first.includes("/course/")) {
        await phone.getByRole("button", { name: "Share", exact: true }).click();
        await phone.getByRole("dialog").waitFor();
        await phone.goBack();
        await phone.getByRole("dialog").waitFor({ state: "detached" });
        equal(phone.url(), first, "the page behind the dialog");
        await phone.getByRole("button", { name: "Share", exact: true }).click();
        await phone
          .getByRole("dialog")
          .getByRole("button", { name: "Close" })
          .click();
        await phone.getByRole("dialog").waitFor({ state: "detached" });
        await phone.getByRole("link", { name: /^(Start|Continue)$/ }).click();
        await phone.locator(".reader-lesson h1").waitFor();
        await phone.goBack();
        await until(() => phone.url() === first, "not back at the course");
      }
      await phone.goBack();
      await phone.getByRole("heading", { name: "Library" }).waitFor();
    },
  );

  await step(
    "a new course from its dialog, exported through the program",
    async () => {
      await phone.goto(`${there}studio`);
      await phone.getByRole("button", { name: "New course" }).click();
      await phone.getByRole("dialog").getByLabel("Title").fill("From a phone");
      await phone
        .getByRole("dialog")
        .getByRole("button", { name: "Create" })
        .click();
      await phone.waitForURL(/\/studio\/.+/);
      await phone.locator(".creation-workspace").waitFor();
      const [download] = await Promise.all([
        phone.waitForEvent("download"),
        phone.getByRole("button", { name: "Export source" }).click(),
      ]);
      assert(
        /^http:.*\/x\/bytes\//.test(download.url()),
        `Android can't save ${download.url()}`,
      );
      await phone.goBack();
      await phone.getByRole("heading", { name: "Studio" }).waitFor();
    },
  );

  await step("answer with the keyboard open, and larger text", async () => {
    await phone.goto(`${there}read/${key}/features`);
    const box = place(phone, "features", "question-showcase", "short");
    await box.scrollIntoViewIfNeeded();
    await phone.setViewportSize({ width: 412, height: 420 }); // the keyboard takes the rest
    await box.locator("input").tap();
    await box
      .locator("input")
      .evaluate((field) => field.scrollIntoView({ block: "center" })); // Android does this
    const at = await box.locator("input").boundingBox();
    assert(at.y > 60 && at.y + at.height < 420, `the field is at ${at.y}`);
    await give(
      phone,
      box,
      { type: "short_answer" },
      answers({ type: "short_answer", answers: ["MCF"] })[0],
    );
    await box.getByRole("button", { name: "Check answer" }).tap();
    await box
      .locator(".question-verdict")
      .getByText(/^Correct/)
      .waitFor();
    await phone.setViewportSize(PHONE.viewport);
    await phone.evaluate(() =>
      localStorage.setItem("theoria-look", JSON.stringify({ text: "larger" })),
    );
    await phone.reload();
    await phone.locator(".reader-lesson h1").waitFor();
    equal((await boxes()).wide, 0, "pixels too wide with larger text");
    await browser.shot(phone, "phone-larger");
  });
} finally {
  await browser.close();
  await stage.stop();
}
process.exit(finish());
