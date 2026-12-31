// Real Sol, on this machine only. Every device is its own daemon with its own home, data and folder, and gets the built
// Theoria bundle the way a person installs it. Nothing touches your own Sol.
//   SOL_BIN      the sol program (default: sol on the PATH)
//   SOL_BUNDLE   the folder build.sh leaves (default: ../build/theoria-OS-ARCH)
//   CHROME       the browser (default: the one Playwright finds)
//   SHOTS        where pictures go (default: ./shots)
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
export const platform = `${process.platform}-${{ x64: "amd64" }[process.arch] ?? process.arch}`;
export const solBin = process.env.SOL_BIN
  ? path.resolve(process.env.SOL_BIN)
  : "sol";
export const bundle = path.resolve(
  process.env.SOL_BUNDLE ?? path.join(here, `../build/theoria-${platform}`),
);
export const shots = path.resolve(
  process.env.SHOTS ?? path.join(here, "shots"),
);

export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export async function until(fn, why, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
      last = undefined;
    } catch (reason) {
      last = reason;
    }
    await wait(120);
  }
  throw new Error(
    `${typeof why === "function" ? why() : why}${last ? `: ${last.message.split("\n")[0]}` : ""}`,
  );
}
export const freePort = () =>
  new Promise((done) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

/** How Sol names a device in the address of an app opened from there (pairedURL in its internal/daemon/hosted.go). */
export const deviceLabel = (device) =>
  crypto
    .createHash("sha256")
    .update(`solnet-device/v1/${device}`)
    .digest("hex")
    .slice(0, 16);

export function startSols() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "theoria-sol-"));
  fs.mkdirSync(path.join(root, "bin"));
  const all = [];

  /** `join`: another device of the same person. `more`: environment variables for its Sol. `offline`: Sol runs without any network but its own loopback. */
  async function device(name, { join, more = {} } = {}) {
    const dir = path.join(root, name.toLowerCase());
    fs.mkdirSync(dir);
    const env = {
      HOME: dir,
      PATH: path.join(root, "bin"),
      SOL_NOTIFY: "off",
      ...more,
    };
    const d = {
      name,
      dir,
      drive: path.join(dir, "drive"),
      async sol(...args) {
        return (
          await run(solBin, [...args, "--dir", dir], {
            env,
            timeout: 60000,
            maxBuffer: 1 << 26,
          })
        ).stdout.trim();
      },
      /** `sol do theoria.<action> …` as an object. */
      async do(action, ...args) {
        return JSON.parse(
          await d.sol("do", `theoria.${action}`, ...args, "--json"),
        );
      },
      /** The error that `sol do` gives, as text. */
      async refuses(action, ...args) {
        try {
          await d.sol("do", `theoria.${action}`, ...args, "--json");
        } catch (reason) {
          return `${reason.stderr}${reason.stdout}`;
        }
        throw new Error(`theoria.${action} ${args.join(" ")} was not refused`);
      },
      async start() {
        const log = fs.openSync(path.join(root, `${name}.log`), "a");
        d.process = spawn(solBin, ["run", "--dir", dir], {
          env,
          stdio: ["ignore", log, log],
          detached: true,
        });
        d.over = new Promise((done) => d.process.once("exit", done));
        await until(
          () => d.sol("status", "--json"),
          `${name}'s Sol did not start`,
          30000,
        );
      },
      async stop(signal = "SIGTERM") {
        if (!d.process) return;
        d.process.kill(signal);
        await Promise.race([d.over, wait(15000)]);
        try {
          process.kill(-d.process.pid, "SIGKILL");
        } catch {
          // Gone already.
        }
        d.process = undefined;
      },
      async install(from = bundle) {
        await d.sol("app", "install", from);
        return d.open();
      },
      /** The address that opens the page, as soon as the program answers. */
      open: () =>
        until(
          async () => {
            await d.do("library");
            return d.sol("open", "--print", "theoria");
          },
          `${name}: Theoria did not start`,
          40000,
        ),
      log: () => fs.readFileSync(path.join(root, `${name}.log`), "utf8"),
      async id() {
        return JSON.parse(await d.sol("status", "--json")).me.device.id;
      },
    };
    all.push(d);
    await d.sol(
      "init",
      ...(join ? ["--join"] : ["--name", name]),
      ...["--device", join ? name : `${name}Anchor`],
      ...["--files", d.drive, "--ui", `127.0.0.1:${await freePort()}`],
      ...["--listen", "127.0.0.1:0", "--transport", "clearnet"],
    );
    await d.start();
    if (join) await d.sol("pair", await join.sol("invite", "--join"));
    return d;
  }
  return {
    root,
    device,
    async stop() {
      await Promise.all(all.map((d) => d.stop().catch(() => {})));
      if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

export const DESK = { viewport: { width: 1280, height: 860 } };
export const PHONE = {
  viewport: { width: 412, height: 785 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
};
export const SMALL = { ...PHONE, viewport: { width: 360, height: 640 } };

/** A browser that keeps a list of everything a page did wrong: errors, blocked content and calls to other addresses. */
export async function startBrowser() {
  const browser = await chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
    args: ["--no-sandbox"],
  });
  const problems = [];
  const pages = [];
  return {
    problems,
    pages,
    async page(who, options = DESK) {
      const context = await browser.newContext({
        acceptDownloads: true,
        ...options,
      });
      context.setDefaultTimeout(12000);
      const page = await context.newPage();
      page.on("pageerror", (reason) =>
        problems.push(`${who}: ${reason.message}`),
      );
      page.on("console", (message) => {
        if (
          message.type() === "error" &&
          !/Failed to load resource|net::ERR/.test(message.text())
        )
          problems.push(`${who}: ${message.text()}`);
      });
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (
          /^http|^ws/.test(url.protocol) &&
          !url.hostname.endsWith("localhost") &&
          url.hostname !== "127.0.0.1"
        )
          problems.push(`${who}: went to ${request.url()}`);
      });
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) =>
          console.error(
            `blocked by the policy: ${event.violatedDirective} ${event.blockedURI} ${event.sample} ${event.sourceFile}:${event.lineNumber}`,
          ),
        );
      });
      pages.push([who, page]);
      return page;
    },
    async shot(page, name, { full = false } = {}) {
      fs.mkdirSync(shots, { recursive: true });
      const was = page.viewportSize();
      if (full) {
        // A window as tall as the page: a stretched picture would leave sticky parts where the scroll had put them.
        const height = await page.evaluate(
          () => (scrollTo(0, 0), document.documentElement.scrollHeight),
        );
        if (height > was.height)
          await page.setViewportSize({
            width: was.width,
            height: Math.min(height, 6000),
          });
      }
      await wait(250);
      await page.screenshot({
        path: path.join(shots, `${name}.png`),
        animations: "disabled",
      });
      if (full) await page.setViewportSize(was);
    },
    close: () => browser.close(),
  };
}

export const assert = (ok, why) => {
  if (!ok) throw new Error(why);
};
export const equal = (got, want, what) =>
  assert(
    JSON.stringify(got) === JSON.stringify(want),
    `${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
  );

/** Runs named steps one after another and counts them. */
export function steps(browser) {
  const results = [];
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : undefined;
  return {
    async step(name, fn) {
      if (only && !only.test(name)) return;
      const start = Date.now();
      try {
        await fn();
        results.push(true);
        console.log(`ok   ${name} (${Date.now() - start} ms)`);
      } catch (reason) {
        results.push(false);
        console.log(
          `FAIL ${name}: ${reason.message.split("\n").slice(0, 6).join(" ")}`,
        );
        if (process.env.TRACE) console.log(reason.stack);
        fs.mkdirSync(shots, { recursive: true });
        for (const [who, page] of browser?.pages ?? []) {
          if (page.isClosed()) continue;
          const text = await page
            .evaluate(() =>
              document.body.innerText.replace(/\s+/g, " ").slice(0, 300),
            )
            .catch(() => "?");
          console.log(`     ${who} at ${page.url()}: ${text}`);
          await page
            .screenshot({
              path: path.join(shots, `fail-${results.length}-${who}.png`),
            })
            .catch(() => {});
        }
      }
    },
    finish() {
      const problems = [...new Set(browser?.problems ?? [])];
      if (problems.length)
        console.log("The pages complained:\n  " + problems.join("\n  "));
      const good = results.filter(Boolean).length;
      console.log(
        `${good} of ${results.length} steps passed${problems.length ? `, ${problems.length} complaints` : ""}`,
      );
      return good === results.length && !problems.length ? 0 : 1;
    },
  };
}
