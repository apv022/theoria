import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let current = location.pathname + location.search + location.hash;
const tell = () => {
  current = location.pathname + location.search + location.hash;
  for (const listener of listeners) listener();
};
addEventListener("popstate", tell);

export type Guard = () => boolean;
let guard: Guard | undefined;
/** Asks before leaving a page with work that isn't stored. Returns a function that stops asking. */
export function guardLeaving(next: Guard): () => void {
  guard = next;
  return () => {
    if (guard === next) guard = undefined;
  };
}

export function navigate(
  href: string,
  options: { readonly replace?: boolean; readonly keep?: boolean } = {},
): void {
  const url = new URL(href, location.href);
  if (url.origin !== location.origin) {
    location.assign(url);
    return;
  }
  const same =
    url.pathname === location.pathname && url.search === location.search;
  if (!same && guard && !guard()) return;
  const next = url.pathname + url.search + url.hash;
  if (next !== current)
    history[options.replace ? "replaceState" : "pushState"](null, "", next);
  tell();
  if (!same && !options.keep) {
    scrollTo(0, 0);
    // The next page is read from its heading, not from wherever the old one had the focus.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>("main h1")
        ?.focus({ preventScroll: true }),
    );
  }
}

export const back = (fallback: string): void => {
  if (history.length > 1) history.back();
  else navigate(fallback, { replace: true });
};

export const useLocation = (): URL => {
  const href = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  return new URL(href, location.origin);
};
