// Two people and three devices, each with a Sol of its own: records follow one person's devices, a course goes only to
// whom it is shared with, and nothing about studying goes with it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  answers,
  changed,
  give,
  pick,
  place,
  testdata,
  zipSync,
} from "./course.mjs";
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
const showcase = testdata("feature-showcase");
const v1 = zipSync(showcase);
const v2 = zipSync(
  changed(showcase, {
    "manifest.yaml": (text) =>
      text.replace('version: "1.1.0"\nsubjects', 'version: "1.2.0"\nsubjects'),
  }),
);
const other = zipSync(testdata("minimal"));
const key = "feature-showcase";
const secrets = [
  "adas-private-answer",
  "adas-private-note",
  "adas-private-handin",
  "adas-private-draft",
];

let ada, laptop, bob, carol, page, bobs, url;
const go = async (on, base, where) => {
  await on.goto(new URL(where, base).href);
  await on.locator("main h1, .reader-lesson h1").first().waitFor();
};
/** Everything a Sol keeps on disk, looked through for some words. */
const finds = (device, words) =>
  words.filter(
    (word) => spawnSync("grep", ["-rqaF", "--", word, device.dir]).status === 0,
  );
const shares = (device, direction) =>
  device
    .do("shares")
    .then((rows) => rows.filter((row) => row.direction === direction));

try {
  await step("three people and a second device", async () => {
    ada = await stage.device("Ada");
    bob = await stage.device("Bob");
    carol = await stage.device("Carol");
    for (const friend of [bob, carol])
      await friend.sol("pair", await ada.sol("invite"));
    laptop = await stage.device("Laptop", { join: ada });
    url = await ada.install();
    await Promise.all([bob, carol, laptop].map((device) => device.install()));
    await until(
      async () => (await ada.sol("people")).includes("Bob"),
      "Ada has no Bob",
    );
  });

  await step("Ada studies, and her laptop has it too", async () => {
    fs.writeFileSync(path.join(ada.dir, "v1.mcf.zip"), v1);
    fs.writeFileSync(path.join(ada.dir, "other.mcf.zip"), other);
    fs.writeFileSync(path.join(ada.dir, "handin.txt"), "adas-private-handin\n");
    await ada.do("import", "--path", path.join(ada.dir, "v1.mcf.zip"));
    await ada.do("import", "--path", path.join(ada.dir, "other.mcf.zip"));
    const at = ["--course", key, "--lesson", "features"];
    await ada.do(
      "answer",
      ...at,
      "--activity",
      "question-showcase",
      "--question",
      "short",
      "--response",
      "adas-private-answer",
    );
    await ada.do("note.save", ...at, "--text", "adas-private-note");
    await ada.do(
      "submit",
      ...at,
      "--activity",
      "portability-assignment",
      "--files",
      path.join(ada.dir, "handin.txt"),
    );
    await ada.do("draft.create", "--title", "adas-private-draft");
    await until(
      async () =>
        (await laptop.do("note.list")).some(
          (note) => note.text === "adas-private-note",
        ),
      "the laptop has no note",
      30000,
    );
    equal(
      (await laptop.do("progress", "--course", key)).percent,
      (await ada.do("progress", "--course", key)).percent,
      "percent on both",
    );
    await laptop.do("bookmark.add", ...at);
    await until(
      async () => (await ada.do("bookmark.list")).length === 1,
      "the bookmark did not come back",
      30000,
    );
  });

  await step("nobody gets anything without being asked for", async () => {
    equal(await shares(bob, "in"), [], "what Bob is offered");
    page = await browser.page("Ada");
    await go(page, url, `/course/${key}`);
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("switch", { name: /Bob/ })
      .or(dialog.getByLabel(/Bob/))
      .first()
      .waitFor();
    equal(
      await dialog.locator("input:checked").count(),
      0,
      "people chosen beforehand",
    );
    await browser.shot(page, "share");
    await dialog.getByLabel(/Bob/).click();
    await until(
      async () => (await shares(ada, "out")).length === 1,
      "not shared",
    );
    await page.keyboard.press("Escape");
  });

  await step("Bob takes it in the page and starts at nothing", async () => {
    bobs = await browser.page("Bob");
    const base = await bob.open();
    await go(bobs, base, "/shared");
    const row = bobs.getByTestId("received");
    await row.waitFor({ timeout: 30000 });
    await browser.shot(bobs, "shared");
    await row.getByRole("button").first().click();
    await until(
      async () => (await bob.do("library")).length === 1,
      "Bob has no course",
      30000,
    );
    equal(
      (await bob.do("progress", "--course", key)).percent,
      0,
      "Bob's percent",
    );
    equal(await bob.do("note.list"), [], "Bob's notes");
    const out = path.join(bob.dir, "copy.mcf.zip");
    await bob.do("export", "--course", key, "--path", out);
    assert(
      fs.readFileSync(out).equals(Buffer.from(v1)),
      "Bob's file is not Ada's",
    );
    await go(bobs, base, `/read/${key}/features`);
    const q = {
      id: "mc",
      type: "multiple_choice",
      answer: "a",
      options: [{ id: "a" }, { id: "b" }],
    };
    const box = place(bobs, "features", "question-showcase", "mc");
    await give(bobs, box, q, answers(q)[0]);
    await box.getByRole("button", { name: "Check answer" }).click();
    await box
      .locator(".question-verdict")
      .getByText(/^Correct/)
      .waitFor();
  });

  await step(
    "nothing about Ada's studying is at Bob's, and Carol has nothing at all",
    async () => {
      equal(
        finds(ada, secrets),
        secrets,
        "the same search at Ada's (it has to work there)",
      );
      equal(finds(bob, secrets), [], "Ada's records at Bob's");
      equal(
        finds(carol, [...secrets, "Feature Showcase"]),
        [],
        "anything at Carol's",
      );
      equal(await shares(carol, "in"), [], "what Carol is offered");
      // Bob can't ask Ada's Theoria either.
      const me = JSON.parse(await ada.sol("status", "--json")).me.person.id;
      const refused = await bob.refuses(
        "progress",
        "--course",
        key,
        "--person",
        me,
      );
      assert(/forbidden|not allowed|denied|grant/i.test(refused), refused);
    },
  );

  await step("a newer version waits until Ada shares it again", async () => {
    fs.writeFileSync(path.join(ada.dir, "v2.mcf.zip"), v2);
    await ada.do(
      "import",
      "--path",
      path.join(ada.dir, "v2.mcf.zip"),
      "--update",
    );
    equal((await shares(bob, "in"))[0].state, "have", "Bob's state before");
    await ada.do("share", "--course", key, "--people", "Bob");
    await until(
      async () => (await shares(bob, "in"))[0].state === "update",
      "Bob sees no update",
      30000,
    );
    const before = await bob.do("progress", "--course", key);
    await bob.do("take", "--from", "Ada", "--course", key, "--update");
    equal((await bob.do("library"))[0].version, "1.2.0", "Bob's version");
    equal(
      (await bob.do("progress", "--course", key)).percent,
      before.percent,
      "Bob's percent",
    );
  });

  await step("Ada stops sharing; Bob keeps his copy", async () => {
    await ada.do("unshare", "--course", key);
    await until(
      async () => (await shares(bob, "in")).length === 0,
      "still offered",
      30000,
    );
    equal((await bob.do("library")).length, 1, "Bob's courses");
  });

  await step(
    "Ada's page opened from another of her devices, the way a phone does it",
    async () => {
      const own = new URL(await laptop.open());
      const label = deviceLabel(await ada.id());
      const there = `http://theoria.${label}.paired-app.${own.host.replace(/^theoria\./, "")}`;
      const phone = await browser.page("phone", PHONE);
      const answer = await phone.goto(there).catch((reason) => reason);
      assert(answer.ok?.(), `${there}: ${answer.status?.() ?? answer}`);
      await phone.locator(`[data-key="${key}"] a`).first().click();
      await phone.locator(".reader-lesson h1").waitFor();
      await phone.getByText("adas-private-note").waitFor();
      await browser.shot(phone, "paired");
      await go(phone, there, "/");
      await phone
        .getByTestId("import-file")
        .setInputFiles(pick("same.mcf.zip", v2));
      await phone.getByText("You already have this one").waitFor();
    },
  );
} finally {
  await browser.close();
  await stage.stop();
}
process.exit(finish());
