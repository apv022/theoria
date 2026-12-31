/* global self, caches, fetch, URL, Response, setTimeout */

// The page registers this file as /sw.js?v=<build>. Every build has its own cache, so the pages and
// the scripts in it always belong together, also after a rollback.
const CACHE = `theoria-${new URL(self.location.href).searchParams.get("v") ?? "dev"}`;

// These pages hold nothing about anyone: they are fetched without cookies and fill themselves from
// this browser's own storage. No other page is ever stored.
const PAGES = [
  "/",
  "/explore",
  "/library",
  "/studio",
  "/studio?tool=compiler",
  "/studio/factory",
  "/studio/batch-upload",
  "/offline",
  "/read/offline",
  "/studio/offline",
  "/preview/offline",
];
const FILES = ["/manifest.webmanifest", "/theoria-mark.svg"];
/** How long a page may take before the stored one is shown. */
const PATIENCE = 6000;

const loading = new Map();

/** Stores one file of the build, once, and gives its text for a style sheet. */
const keep = (cache, path) => {
  const load = async () => {
    if (await cache.match(path)) return "";
    const response = await fetch(path);
    // The whole body is read in every case: an unread one keeps its connection, and a browser only
    // has a few for one site.
    const body = await response.blob();
    if (response.ok)
      await cache.put(path, new Response(body, { headers: response.headers }));
    return path.endsWith(".css") ? body.text() : "";
  };
  if (!loading.has(path))
    loading.set(
      path,
      load().finally(() => loading.delete(path)),
    );
  return loading.get(path);
};

/** Stores a page together with the scripts, styles and fonts it names. */
const keepPage = async (cache, page) => {
  const response = await fetch(page, {
    cache: "reload",
    credentials: "omit",
  });
  const html = await response.text();
  if (!response.ok || response.redirected) return;
  await cache.put(page, new Response(html, { headers: response.headers }));
  // The names stand in the page as addresses and, inside its data, as text: "[id]" and "%5Bid%5D".
  const parts = new Set(
    [...html.matchAll(/static\/(?:chunks|css|media)\/[^"'\\\s?<>]+/g)].map(
      ([path]) =>
        `/_next/${path.replaceAll("[", "%5B").replaceAll("]", "%5D")}`,
    ),
  );
  await Promise.all(
    [...parts].map(async (part) => {
      const css = await keep(cache, part);
      await Promise.all(
        [...css.matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map(
          ([, font]) =>
            keep(cache, new URL(font, self.location.origin + part).pathname),
        ),
      );
    }),
  );
};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        [
          ...PAGES.map((page) => keepPage(cache, page)),
          ...FILES.map((file) => keep(cache, file)),
          // A page that can't be fetched now is only missing without a network.
        ].map((task) => task.catch(() => undefined)),
      ),
    ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  const { type, urls } = event.data ?? {};
  if (type === "SKIP_WAITING") event.waitUntil(self.skipWaiting());
  // The page that asks is of this build already. Only other open tabs can be in the middle of
  // something with the old one.
  if (type === "TAKE_OVER_IF_ALONE")
    event.waitUntil(
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((open) =>
          open.filter((client) => client.frameType !== "nested").length > 1
            ? event.source?.postMessage({ type: "OTHER_TABS_OPEN" })
            : self.skipWaiting(),
        ),
    );
  if (type === "CACHE_URLS" && Array.isArray(urls))
    event.waitUntil(
      caches.open(CACHE).then((cache) =>
        Promise.all(
          urls
            .map((value) => new URL(String(value), self.location.origin))
            .filter(
              (url) =>
                url.origin === self.location.origin &&
                url.pathname.startsWith("/_next/static/"),
            )
            .map((url) => keep(cache, url.pathname).catch(() => undefined)),
        ),
      ),
    );
});

const storedPage = async ({ pathname, searchParams }) => {
  const compiler = "/studio?tool=compiler";
  if (pathname === "/compile") return Response.redirect(compiler);
  const cache = await caches.open(CACHE);
  const page =
    pathname === "/studio" && searchParams.get("tool") === "compiler"
      ? compiler
      : !PAGES.includes(pathname) &&
          /^\/(read|studio|preview)\/./.test(pathname)
        ? `/${pathname.split("/")[1]}/offline`
        : pathname;
  return PAGES.includes(page) ? cache.match(page) : undefined;
};

const navigate = async (request, url) => {
  const network = fetch(request);
  const slow = new Promise((resolve) => setTimeout(resolve, PATIENCE)).then(
    () => storedPage(url),
  );
  try {
    return (await Promise.race([network, slow])) ?? (await network);
  } catch {
    const cache = await caches.open(CACHE);
    return (
      (await storedPage(url)) ??
      (await cache.match("/offline")) ??
      Response.error()
    );
  }
};

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/"))
    return;
  if (request.mode === "navigate") {
    event.respondWith(navigate(request, url));
    return;
  }
  // The names of these files change with their content.
  if (url.pathname.startsWith("/_next/static/") || FILES.includes(url.pathname))
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(url.pathname);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok)
          event.waitUntil(
            cache.put(url.pathname, response.clone()).catch(() => undefined),
          );
        return response;
      }),
    );
});
