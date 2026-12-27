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
    const name = /^\.\/(auth-provider|sync-status|studio-publishing-panel)$/.exec(source)?.[1];
    if (name) return resolve(shims, `${name}.tsx`);
    if (/platform|supabase/.test(source))
      throw new Error(`${importer} brings ${source} into the Sol app`);
    return null;
  },
});

export default defineConfig({
  root: here,
  plugins: [withoutHosting(), react()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: "next/link", replacement: resolve(shims, "next-link.tsx") },
      { find: "next/image", replacement: resolve(shims, "next-image.tsx") },
      { find: "next/navigation", replacement: resolve(shims, "next-navigation.ts") },
      { find: "@theoria/mcf-browser", replacement: resolve(shims, "mcf-browser.ts") },
      { find: "@theoria/local-store", replacement: resolve(shims, "local-store.ts") },
      { find: "@theoria/sync", replacement: resolve(shims, "nothing.ts") },
      { find: "@theoria/platform-client", replacement: resolve(shims, "nothing.ts") },
    ],
  },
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
