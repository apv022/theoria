import { useSyncExternalStore } from "react";
import { explain, get, type State } from "./api";

export interface Change {
  readonly kind: "library" | "learning" | "drafts" | "shares" | "people";
  readonly course?: string;
  readonly remote?: boolean;
}

interface Snapshot {
  readonly state?: State;
  readonly error?: string;
  /** False while the program can't be reached. What is on the screen stays there. */
  readonly connected: boolean;
}

let snapshot: Snapshot = { connected: true };
const listeners = new Set<() => void>();
const changes = new Set<(change: Change) => void>();

const set = (next: Partial<Snapshot>) => {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
};

let loading: Promise<void> | undefined;
let again = false;

/** Asks for the library, shares and drafts. Calls that come while one is running become one more. */
export function refresh(): Promise<void> {
  if (loading) {
    again = true;
    return loading;
  }
  loading = get<State>("/x/state")
    .then((state) => {
      const { error: _error, ...rest } = snapshot;
      void _error;
      snapshot = rest;
      set({ state, connected: true });
    })
    .catch((reason: unknown) =>
      set({ error: explain(reason), connected: false }),
    )
    .finally(() => {
      loading = undefined;
      if (again) {
        again = false;
        void refresh();
      }
    });
  return loading;
}

let timer: ReturnType<typeof setTimeout> | undefined;
const soon = () => {
  clearTimeout(timer);
  timer = setTimeout(() => void refresh(), 120);
};

export function onChange(listener: (change: Change) => void): () => void {
  changes.add(listener);
  return () => changes.delete(listener);
}

let loadedVersion: string | undefined;

/** Follows what this and the person's other devices change. */
export function follow(): void {
  let source: EventSource | undefined;
  let heard = Date.now();
  const connect = () => {
    source?.close();
    heard = Date.now();
    source = new EventSource("/x/events");
    source.addEventListener("hello", (event) => {
      heard = Date.now();
      const { version } = JSON.parse(event.data as string) as {
        version: string;
      };
      // After an update the open page is the old one. A new page load gets the new one; nothing is lost by it, because
      // answers are stored as they are given.
      if (loadedVersion && loadedVersion !== version)
        dispatchEvent(new Event("theoria-updated"));
      loadedVersion = version;
      set({ connected: true });
      for (const listener of changes) listener({ kind: "library" });
      soon();
    });
    source.addEventListener("change", (event) => {
      const change = JSON.parse(event.data as string) as Change;
      for (const listener of changes) listener(change);
      soon();
    });
    source.onerror = () => {
      if (Date.now() - heard > 3000) set({ connected: false });
      // A refused stream isn't tried again by the browser.
      if (source?.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
    };
  };
  connect();
  addEventListener("online", connect);
  document.addEventListener("visibilitychange", () => {
    // A phone cuts the line of a page in the background.
    if (
      document.visibilityState === "visible" &&
      source?.readyState !== EventSource.OPEN
    )
      connect();
  });
}

export const useApp = (): Snapshot =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
