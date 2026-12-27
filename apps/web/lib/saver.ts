export interface Saver<T> {
  /** Saves the newest value. While one is being written, only the last one asked for waits. */
  save(value: T): void;
  retry(): void;
  /** False while something isn't stored yet. */
  readonly settled: boolean;
}

/** Writes in order, one at a time, and keeps a value that couldn't be written until it can. */
export function createSaver<T>(
  write: (value: T) => Promise<void>,
  onResult: (problem: unknown) => void,
): Saver<T> {
  let waiting: { readonly value: T } | undefined;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    let problem: unknown;
    while (waiting && problem === undefined) {
      const current = waiting;
      waiting = undefined;
      try {
        await write(current.value);
      } catch (reason) {
        problem = reason ?? new Error("Unknown storage failure.");
        waiting ??= current;
      }
    }
    running = false;
    onResult(problem);
  };
  return {
    save(value) {
      waiting = { value };
      void run();
    },
    retry: () => void run(),
    get settled() {
      return !running && !waiting;
    },
  };
}
