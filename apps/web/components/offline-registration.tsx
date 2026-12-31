"use client";

import { useEffect, useRef, useState } from "react";

export function OfflineRegistration() {
  const [offline, setOffline] = useState(false);
  const [update, setUpdate] = useState<ServiceWorker | undefined>();
  const [replaced, setReplaced] = useState(false);
  const [registrationError, setRegistrationError] = useState(false);
  const updateRequested = useRef(false);

  useEffect(() => {
    let active = true;
    let stop = () => {};
    const updateConnectivity = () => setOffline(!navigator.onLine);
    updateConnectivity();
    window.addEventListener("online", updateConnectivity);
    window.addEventListener("offline", updateConnectivity);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      const build = `v=${process.env.THEORIA_BUILD}`;
      let reloading = false;
      const changed = () => {
        // Another tab moved on to a newer build. This page still runs the old one.
        if (!updateRequested.current)
          setReplaced(
            !navigator.serviceWorker.controller?.scriptURL.endsWith(build),
          );
        if (!updateRequested.current || reloading) return;
        reloading = true;
        location.reload();
      };
      navigator.serviceWorker.addEventListener("controllerchange", changed);
      // This page is of the new build already, so the worker may take over by itself, unless another
      // tab still works with the old one. Then the person decides.
      const offer = (worker: ServiceWorker) => {
        const answered = (event: MessageEvent<{ type?: string }>) => {
          if (event.data?.type !== "OTHER_TABS_OPEN") return;
          navigator.serviceWorker.removeEventListener("message", answered);
          if (active) setUpdate(worker);
        };
        navigator.serviceWorker.addEventListener("message", answered);
        // Not while the page still loads its parts through the old worker: Chromium then puts the change off until the
        // next page is opened, and that page can hang.
        setTimeout(
          () => worker.postMessage({ type: "TAKE_OVER_IF_ALONE" }),
          2000,
        );
      };
      // What this visit loaded before the worker was there, like the compiler, is kept as well.
      const keepLoaded = () => {
        const urls = performance
          .getEntriesByType("resource")
          .map((entry) => entry.name)
          .filter((name) => name.includes("/_next/static/"));
        void navigator.serviceWorker.ready.then((registration) =>
          registration.active?.postMessage({ type: "CACHE_URLS", urls }),
        );
      };
      const loaded = setTimeout(keepLoaded, 3000);
      stop = () => {
        clearTimeout(loaded);
        navigator.serviceWorker.removeEventListener(
          "controllerchange",
          changed,
        );
      };
      void navigator.serviceWorker
        .register(`/sw.js?${build}`, { scope: "/" })
        .then((registration) => {
          if (registration.waiting) offer(registration.waiting);
          const installing = registration.installing;
          if (!installing || !navigator.serviceWorker.controller) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed") offer(installing);
          });
        })
        .catch(() => {
          if (active) setRegistrationError(true);
        });
    }
    return () => {
      active = false;
      stop();
      window.removeEventListener("online", updateConnectivity);
      window.removeEventListener("offline", updateConnectivity);
    };
  }, []);

  return (
    <div className="runtime-notices" aria-live="polite">
      {offline ? (
        <p className="offline-banner" role="status">
          Offline — Library, Reader progress, and Creation Studio drafts remain
          local.
        </p>
      ) : null}
      {update ? (
        <p className="update-banner" role="status">
          An application update is ready.
          <button
            type="button"
            onClick={() => {
              updateRequested.current = true;
              update.postMessage({ type: "SKIP_WAITING" });
            }}
          >
            Update now
          </button>
          <button type="button" onClick={() => setUpdate(undefined)}>
            Later
          </button>
        </p>
      ) : null}
      {replaced ? (
        <p className="update-banner" role="status">
          Theoria was updated in another tab.
          <button type="button" onClick={() => location.reload()}>
            Reload this one
          </button>
          <button type="button" onClick={() => setReplaced(false)}>
            Later
          </button>
        </p>
      ) : null}
      {registrationError ? (
        <p className="sr-only" role="status">
          Offline installation is unavailable; the application remains usable
          online.
        </p>
      ) : null}
    </div>
  );
}
