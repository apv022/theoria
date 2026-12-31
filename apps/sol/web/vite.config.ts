import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const shims = resolve(here, "src/shims");
const hosted = resolve(here, "../../web/components");

/**
 * The website's components are used as they are. What they take from the website's own surroundings
 * (accounts, publishing, account sync) is replaced here, so none of it is in this app.
 */
const withoutHosting = (): Plugin => ({
  name: "theoria-without-hosting",
  enforce: "pre",
  resolveId(source, importer) {
    if (!importer?.startsWith(hosted)) return null;
    const name =
      /^\.\/(auth-provider|sync-status|studio-publishing-panel)$/.exec(
        source,
      )?.[1];
    if (name) return resolve(shims, `${name}.tsx`);
    const lib = /^\.\.\/lib\/(lesson-address|learner-backup)$/.exec(
      source,
    )?.[1];
    if (lib) return resolve(shims, `${lib}.ts`);
    if (/platform|supabase/.test(source))
      throw new Error(`${importer} brings ${source} into the Sol app`);
    return null;
  },
});

/** Every browser this app runs in reads WOFF2, so KaTeX's older font formats would only make the app larger. */
const onlyWoff2 = (): Plugin => ({
  name: "theoria-only-woff2",
  enforce: "pre",
  transform(code, id) {
    if (!/katex(\.min)?\.css/.test(id)) return null;
    return code.replace(
      /,\s*url\([^)]+\.(?:woff|ttf)\)\s*format\([^)]+\)/g,
      "",
    );
  },
});

/** Writes the licences of everything that ends up in the bundle. build.sh adds those of the Go program. */
const licences = (): Plugin => ({
  name: "theoria-licences",
  generateBundle(_options, bundle) {
    const found = new Map<string, string>();
    const text = (folder: string): string =>
      readdirSync(folder)
        .filter((name) => /^(licen[cs]e|copying|notice)/i.test(name))
        .map((name) => readFileSync(resolve(folder, name), "utf8").trim())
        .join("\n\n");
    for (const file of Object.values(bundle))
      for (const id of file.type === "chunk" ? Object.keys(file.modules) : []) {
        const folder = /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(
          id,
        )?.[1];
        if (!folder || !existsSync(resolve(folder, "package.json"))) continue;
        const { name, version, license } = JSON.parse(
          readFileSync(resolve(folder, "package.json"), "utf8"),
        ) as {
          name: string;
          version: string;
          license?: string;
        };
        if (!license) throw new Error(`${name} names no licence`);
        found.set(`${name} ${version} (${license})`, text(folder));
      }
    const katex = resolve(here, "node_modules/katex");
    found.set(
      `katex fonts ${(JSON.parse(readFileSync(resolve(katex, "package.json"), "utf8")) as { version: string }).version} (MIT)`,
      text(katex),
    );
    found.set(
      "UI kit (MIT)",
      readFileSync(resolve(here, "vendor/ui-kit/LICENSE"), "utf8").trim(),
    );
    const line = "=".repeat(78);
    this.emitFile({
      type: "asset",
      fileName: "licences.txt",
      source: `Theoria contains the work of others. Thank you.\n\n${[...found]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, body]) => `${line}\n${name}\n${line}\n\n${body}\n`)
        .join("\n")}`,
    });
  },
});

export default defineConfig({
  root: here,
  plugins: [withoutHosting(), onlyWoff2(), react(), licences()],
  resolve: {
    dedupe: ["preact"],
    alias: [
      { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
      { find: /^react-dom$/, replacement: "preact/compat" },
      { find: /^react\/jsx-runtime$/, replacement: "preact/jsx-runtime" },
      { find: /^react$/, replacement: "preact/compat" },
      { find: "next/link", replacement: resolve(shims, "next-link.tsx") },
      { find: "next/image", replacement: resolve(shims, "next-image.tsx") },
      {
        find: "next/navigation",
        replacement: resolve(shims, "next-navigation.ts"),
      },
      {
        find: "@theoria/mcf-browser",
        replacement: resolve(shims, "mcf-browser.ts"),
      },
      {
        find: "@theoria/local-store",
        replacement: resolve(shims, "local-store.ts"),
      },
      { find: "@theoria/sync", replacement: resolve(shims, "nothing.ts") },
      {
        find: "@theoria/platform-client",
        replacement: resolve(shims, "nothing.ts"),
      },
    ],
  },
  // The website's own service worker isn't here: Sol's keeps the app's files.
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: resolve(here, "../dist"),
    // build.sh empties it; .keep has to stay for a checkout without a build.
    emptyOutDir: false,
    target: "es2022",
    // Sol's policy allows files from this address only, so nothing is inlined.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    cssCodeSplit: false,
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: resolve(here, "index.html") },
  },
});
