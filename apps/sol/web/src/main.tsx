import { lazy, Suspense, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../vendor/ui-kit/ui.css";
import "katex/dist/katex.min.css";
import "./app.css";
import "../../../web/app/study.css";
import { get } from "./api";
import { followSol, pairedPhone } from "./look";
import { useLocation } from "./router";
import Link from "./shims/next-link";
import { follow, refresh, useApp } from "./state";
import { Button, complain, Empty, Icon, PageHead } from "./parts/ui";
import { CoursePage } from "./pages/course";
import { Library } from "./pages/library";

import { Saved } from "./pages/saved";
import { SearchPage } from "./pages/search";
import { Settings } from "./pages/settings";
import { Shared } from "./pages/shared";
const Read = lazy(async () => ({
  default: (await import("./pages/read")).Read,
}));
const Studio = lazy(async () => ({
  default: (await import("./pages/studio")).Studio,
}));
const StudioDraft = lazy(async () => ({
  default: (await import("./pages/studio")).StudioDraft,
}));

const places = [
  { href: "/", label: "Library", icon: "book" },
  { href: "/search", label: "Search", icon: "search" },
  { href: "/saved", label: "Saved", icon: "bookmark" },
  { href: "/shared", label: "Shared", icon: "people" },
  { href: "/studio", label: "Studio", icon: "edit" },
  { href: "/settings", label: "Settings", icon: "settings" },
] as const;

/** Which place an address belongs to. */
const placeOf = (path: string): string => {
  const first = path.split("/")[1] ?? "";
  return first === "course" ? "/" : `/${first}`;
};

function Places({
  current,
  on,
  waiting,
}: {
  readonly current: string;
  readonly on: "rail" | "tabs";
  readonly waiting: number;
}) {
  return places
    .filter((place) => on === "rail" || place.href !== "/shared")
    .map((place) => (
      <Link
        key={place.href}
        href={place.href}
        aria-current={current === place.href ? "page" : undefined}
      >
        <Icon name={place.icon} />
        <span>{place.label}</span>
        {place.href === "/shared" && waiting ? (
          <span className="ui-count">{waiting}</span>
        ) : null}
      </Link>
    ));
}

function Page({ path }: { readonly path: string }) {
  const [, first = "", second] = path
    .split("/")
    .map((part) => decodeURIComponent(part));
  switch (first) {
    case "":
      return <Library />;
    case "search":
      return <SearchPage />;
    case "saved":
      return <Saved />;
    case "shared":
      return <Shared />;
    case "studio":
      return second ? <StudioDraft key={second} id={second} /> : <Studio />;
    case "settings":
      return <Settings />;
    case "course":
      if (second) return <CoursePage key={second} id={second} />;
      break;
    case "read":
      if (second) return <Read key={second} id={second} />;
  }
  return (
    <main className="page">
      <PageHead title="No such page" />
      <Empty
        title="There is nothing at this address"
        actions={
          <Link className="ui-button" data-variant="primary" href="/">
            Go to the library
          </Link>
        }
      />
    </main>
  );
}

function App() {
  const { state, error, connected } = useApp();
  const { pathname } = useLocation();
  const [updated, setUpdated] = useState(false);
  const [home, setHome] = useState<string>();
  useEffect(() => {
    if (pairedPhone) return;
    get<{ home?: string }>("/_sol/nav").then(
      (nav) => setHome(nav.home),
      () => {},
    );
  }, []);
  useEffect(() => {
    const update = () => setUpdated(true);
    const refused = (event: Event) =>
      complain(new Error((event as CustomEvent<string>).detail));
    addEventListener("theoria-updated", update);
    addEventListener("theoria-refused", refused);
    return () => {
      removeEventListener("theoria-updated", update);
      removeEventListener("theoria-refused", refused);
    };
  }, []);
  const current = placeOf(pathname);
  const waiting =
    state?.shares.filter(
      (share) => share.direction === "in" && share.state !== "have",
    ).length ?? 0;
  const notices = (
    <>
      {updated ? (
        <div className="notice" role="status">
          <p>Theoria was updated.</p>
          <Button size="sm" onClick={() => location.reload()}>
            Load the new version
          </Button>
        </div>
      ) : null}
      {!connected ? (
        <div className="notice" data-tone="warning" role="status">
          <p>
            {error ?? "Theoria can't be reached."} It connects again by itself.
          </p>
        </div>
      ) : null}
    </>
  );
  // While reading there is only the course. Its own bar leads back.
  if (current === "/read")
    return (
      <>
        {notices}
        <Page path={pathname} />
      </>
    );
  return (
    <>
      <a className="ui-skip" href="#content">
        Skip to content
      </a>
      <div className="ui-shell">
        <aside className="ui-rail" aria-label="Theoria">
          <Link className="ui-rail-brand" href="/">
            <img src="/mark.svg" alt="" width={28} height={28} /> Theoria
          </Link>
          <nav className="ui-nav" aria-label="Places">
            <Places current={current} on="rail" waiting={waiting} />
          </nav>
          {home ? (
            <nav className="ui-nav ui-rail-foot" aria-label="Sol">
              <a href={home}>
                <Icon name="home" /> <span>Sol</span>
              </a>
            </nav>
          ) : null}
        </aside>
        <div className="ui-shell-main" id="content">
          {notices}
          {state || !error ? (
            <Page path={pathname} />
          ) : (
            <Empty title="Theoria isn't answering">{error}</Empty>
          )}
        </div>
      </div>
      <nav className="ui-tabbar" aria-label="Places">
        <Places current={current} on="tabs" waiting={waiting} />
      </nav>
    </>
  );
}

followSol();
void refresh();
follow();
if (!pairedPhone) {
  const manifest = document.createElement("link");
  manifest.rel = "manifest";
  manifest.href = "/_sol/manifest.webmanifest";
  document.head.append(manifest);
  // Sol's own worker keeps the app's files, so the page opens while Sol is starting.
  if ("serviceWorker" in navigator)
    void navigator.serviceWorker
      .register("/_sol/sw.js", { scope: "/" })
      .catch(() => {});
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense
      fallback={
        <main className="page" role="status">
          Opening…
        </main>
      }
    >
      <App />
    </Suspense>
  </StrictMode>,
);
