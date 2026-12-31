// Installing with one line and updating with `sol update --apps`, the way a release on GitHub works: the same unchanged
// Sol, the same scripts, a key made for this run, and a stand-in for github.com on this machine.
//   SOLPUBLISH   Sol's solpublish program
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testdata, zipSync } from "./course.mjs";
import {
  assert,
  equal,
  platform,
  solBin,
  startBrowser,
  startSols,
  steps,
  until,
} from "./stage.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const release = path.join(here, "../release.sh");
const repository = "apv022/theoria";
const stage = startSols();
const browser = await startBrowser();
const { step, finish } = steps(browser);
const at = (...names) => path.join(stage.root, ...names);
const key = "feature-showcase";

// github.com, as far as Sol asks for it.
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "2",
    "-subj",
    "/CN=github.com",
    "-addext",
    "subjectAltName=DNS:github.com",
    "-keyout",
    at("tls.key"),
    "-out",
    at("tls.crt"),
  ],
  { stdio: "ignore" },
);
let latest;
const asked = [];
const github = https.createServer(
  { key: fs.readFileSync(at("tls.key")), cert: fs.readFileSync(at("tls.crt")) },
  (request, answer) => {
    asked.push(request.url);
    const base = `/${repository}/releases`;
    const record = request.url === `${base}/latest/download/sol-channel.bin`;
    const found = new RegExp(
      `^${base}/download/v([0-9.]+)/(theoria-[a-z0-9-]+\\.tar)$`,
    ).exec(request.url);
    const file = record
      ? latest && at(latest, "sol-channel.bin")
      : found && at(found[1], found[2]);
    if (!file || !fs.existsSync(file)) return void answer.writeHead(404).end();
    answer.writeHead(200, { "content-length": fs.statSync(file).size });
    fs.createReadStream(file).pipe(answer);
  },
);
await new Promise((done) => github.listen(0, "127.0.0.1", done));
const proxy = http.createServer((_, answer) => answer.writeHead(403).end());
proxy.on("connect", (request, socket) => {
  if (request.url !== "github.com:443")
    return void socket.end("HTTP/1.1 403 no\r\n\r\n");
  const there = net.connect(github.address().port, "127.0.0.1", () => {
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    there.pipe(socket).pipe(there);
  });
  for (const end of [there, socket])
    end.on("error", () => (there.destroy(), socket.destroy()));
});
await new Promise((done) => proxy.listen(0, "127.0.0.1", done));

const newKey = (name) =>
  /^Channel \S+ (\S+)$/m.exec(
    execFileSync(
      solBin,
      [
        "channel",
        "new",
        name,
        "--out",
        at(`${name}.key`),
        "--dir",
        at("nowhere"),
      ],
      { encoding: "utf8" },
    ),
  )[1];
const publisher = newKey("owner");
const stranger = newKey("stranger");
const tool = (...args) =>
  execFileSync(release, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PAGE_BUILT: "1" },
  });
const publish = (
  version,
  previous,
  by = "owner",
  who = publisher,
  more = {},
) => {
  Object.assign(process.env, more);
  tool("stage", version, who, at(version));
  tool(
    "sign",
    version,
    who,
    at(version),
    previous ? at(previous, "sol-channel.bin") : "--first",
    at(`${by}.key`),
  );
  for (const name of Object.keys(more)) delete process.env[name];
};

let ada, page;
const installed = async () =>
  JSON.parse(await ada.sol("apps", "--json")).find(
    (app) => (app.manifest ?? app).id === "theoria",
  );
const version = async () => {
  const app = await installed();
  return (app.manifest ?? app).version;
};
const refused = async (...args) => {
  try {
    await ada.sol(...args);
  } catch (reason) {
    return `${reason.stdout}${reason.stderr}`;
  }
  throw new Error(`${args.join(" ")} was not refused`);
};

try {
  await step("two signed releases, built the same every time", async () => {
    publish("0.1.0");
    publish("0.1.1", "0.1.0", "owner", publisher, {
      NO_DATA_CHANGE_FROM: "0.1.0",
    });
    tool("stage", "0.1.0", publisher, at("again"));
    for (const name of fs.readdirSync(at("again")))
      assert(
        fs
          .readFileSync(at("again", name))
          .equals(fs.readFileSync(at("0.1.0", name))),
        `${name} differs`,
      );
    let why = "";
    try {
      tool("sign", "0.1.1", publisher, at("again"), "--first", at("owner.key"));
    } catch (reason) {
      why = String(reason.stderr);
    }
    assert(why, "a package of another version was signed");
  });

  await step("install with the line that verify prints", async () => {
    ada = await stage.device("Ada", {
      more: {
        HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`,
        SSL_CERT_FILE: at("tls.crt"),
      },
    });
    latest = "0.1.0";
    const line = tool("verify", "0.1.0", publisher, at("0.1.0"), "--first")
      .split("\n")
      .filter((item) => item.startsWith("sol app bootstrap"))
      .find((item) =>
        item.endsWith(
          crypto
            .createHash("sha256")
            .update(fs.readFileSync(at("0.1.0", `theoria-${platform}.tar`)))
            .digest("hex"),
        ),
      );
    const wrong = line.split(" ").slice(1);
    wrong[wrong.length - 2] = stranger;
    await refused(...wrong);
    await ada.sol(...line.split(" ").slice(1));
    const url = await ada.open();
    equal(await version(), "0.1.0", "version");
    fs.writeFileSync(
      at("course.mcf.zip"),
      zipSync(testdata("feature-showcase")),
    );
    await ada.do("import", "--path", at("course.mcf.zip"));
    page = await browser.page("Ada");
    await page.goto(`${url}read/${key}/features`);
    await page
      .locator('[id="place-features:question-showcase:short"] input')
      .fill("kept");
    await until(
      async () => (await ada.do("library"))[0].started,
      "nothing stored",
    );
  });

  let before;
  const records = async () => ({
    ...(await ada.do("progress", "--course", key)),
    studied_at: undefined, // opening the page counts
  });
  await step(
    "sol update --apps: check, update, records kept, the open page notices",
    async () => {
      await ada.sol("update", "--apps", "--check");
      latest = "0.1.1";
      before = await records();
      const offer = await ada.sol("update", "--apps", "--check");
      assert(offer.includes("0.1.1"), offer);
      equal(await version(), "0.1.0", "a check changed the version");
      await ada.sol("update", "--apps");
      await ada.open();
      equal(await version(), "0.1.1", "version");
      equal(await records(), before, "progress");
      await page.getByText("Theoria was updated.").waitFor({ timeout: 20000 });
      await page.reload();
      equal(
        await page
          .locator('[id="place-features:question-showcase:short"] input')
          .inputValue(),
        "kept",
        "the answer",
      );
    },
  );

  await step("go back to the version before, and forward", async () => {
    await ada.sol("do", "sol.apps.rollback", "--id", "theoria");
    await ada.open();
    equal(await version(), "0.1.0", "version");
    equal(await records(), before, "progress");
    const held = await ada
      .sol("update", "--apps")
      .catch((reason) => `${reason.stdout}${reason.stderr}`);
    equal(await version(), "0.1.0", `a rollback is held (${held})`);
    publish("0.1.2", "0.1.1");
    latest = "0.1.2";
    await ada.sol("update", "--apps");
    await ada.open();
    equal(await version(), "0.1.2", "version");
  });

  await step(
    "another key, a changed package and an old release change nothing",
    async () => {
      publish("0.1.3", undefined, "stranger", stranger);
      latest = "0.1.3";
      await ada.sol("update", "--apps").catch(() => {});
      equal(await version(), "0.1.2", "after another key");
      publish("0.1.4", "0.1.2");
      const file = at("0.1.4", `theoria-${platform}.tar`);
      const bytes = fs.readFileSync(file);
      bytes[bytes.length >> 1] ^= 1;
      fs.writeFileSync(file, bytes);
      latest = "0.1.4";
      await ada.sol("update", "--apps").catch(() => {});
      equal(await version(), "0.1.2", "after a changed package");
      latest = "0.1.0";
      await ada.sol("update", "--apps").catch(() => {});
      equal(await version(), "0.1.2", "after an old release");
      equal(await records(), before, "progress");
    },
  );

  await step("without a network everything still works", async () => {
    proxy.close();
    github.close();
    await ada.sol("update", "--apps").catch(() => {});
    equal(
      (await ada.do("search", "--query", "portable")).length > 0,
      true,
      "search",
    );
    await page.reload();
    await page.locator(".reader-lesson h1").waitFor();
    assert(
      asked.every((url) => url.startsWith(`/${repository}/releases/`)),
      asked.join(" "),
    );
  });
} finally {
  await browser.close();
  proxy.close();
  github.close();
  await stage.stop();
}
process.exit(finish());
