import type { LearnerProgress } from "@theoria/package-model";
import {
  coursePercent,
  lessonsOf,
  prepareActivity,
  refreshAllCompletion,
  type ReaderStructure,
} from "@theoria/reader";
import { ApiError, enc, explain, get, post, unreachable } from "./api";
import { onChange } from "./state";

export interface Note {
  readonly lesson: string;
  readonly activity?: string;
  readonly quote?: string;
  readonly text?: string;
  readonly at: number;
}

/** The program's answer: the reader's own record, plus what only this app keeps. */
export interface Progress extends LearnerProgress {
  readonly blob: string;
  readonly notes: Readonly<Record<string, Note>>;
  readonly currentActivityId?: string;
  readonly missing?: readonly string[];
}

/** One thing the learner did, as a record to store. */
interface Op {
  readonly key: string;
  readonly value?: unknown;
  /** Checking an answer and submitting count as an attempt, so a later change never replaces them. */
  readonly firm?: boolean;
  readonly at: number;
}

export interface LearnerView {
  readonly progress: Progress;
  /** Why the newest work isn't stored yet. It is kept in this browser until it is. */
  readonly unsaved?: string;
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** What changed between two records, as records to store. */
export function difference(
  before: Progress,
  after: Progress,
  assessments: ReadonlySet<string>,
): Omit<Op, "at">[] {
  const ops: Omit<Op, "at">[] = [];
  const each = <T>(
    a: Readonly<Record<string, T>> | undefined,
    b: Readonly<Record<string, T>> | undefined,
    take: (key: string, now: T | undefined, was: T | undefined) => void,
  ) => {
    if (a === b) return;
    for (const key of new Set([
      ...Object.keys(a ?? {}),
      ...Object.keys(b ?? {}),
    ]))
      if (a?.[key] !== b?.[key]) take(key, b?.[key], a?.[key]);
  };
  each(before.questions, after.questions, (key, now, was) => {
    if (!now) return;
    const check =
      now.attempts > (was?.attempts ?? 0) &&
      !assessments.has(key.slice(0, key.lastIndexOf(":")));
    if (check)
      ops.push({
        key: `q/${key}`,
        value: { r: now.response, check: true },
        firm: true,
      });
    else if (!same(now.response, was?.response))
      ops.push({ key: `q/${key}`, value: { r: now.response } });
  });
  each(before.assessments, after.assessments, (key, now, was) => {
    if (now && now.attempts > (was?.attempts ?? 0))
      ops.push({ key: `submit ${key}`, firm: true });
  });
  each(before.viewedActivities, after.viewedActivities, (key, now) => {
    if (now) ops.push({ key: `v/${key}`, value: true });
  });
  each(before.manualCompletions, after.manualCompletions, (key, now) => {
    ops.push({ key: `m/${key}`, value: now ? true : null });
  });
  each(before.assignmentDrafts, after.assignmentDrafts, (key, now) => {
    ops.push({
      key: `d/${key}`,
      value: now ? { text: now.text ?? "", url: now.url ?? "" } : null,
    });
  });
  each(
    before.assignmentSubmissions,
    after.assignmentSubmissions,
    (key, now) => {
      if (now)
        ops.push({
          key: `f/${key}`,
          value: { text: now.text, url: now.url, files: now.files },
        });
    },
  );
  each(before.reviews, after.reviews, (key, now) => {
    ops.push({
      key: `r/${key}`,
      value: now
        ? { levels: now.levels, points: now.points, note: now.note }
        : null,
    });
  });
  each(before.bookmarks, after.bookmarks, (key, now) => {
    ops.push({ key: `b/${key}`, value: now && !now.removedAt ? {} : null });
  });
  each(before.notes, after.notes, (key, now) => {
    ops.push({ key: `n/${key}`, value: now ?? null });
  });
  if (
    after.currentLessonId &&
    (after.currentLessonId !== before.currentLessonId ||
      after.currentActivityId !== before.currentActivityId)
  )
    ops.push({
      key: "at",
      value: {
        l: after.currentLessonId,
        ...(after.currentActivityId ? { a: after.currentActivityId } : {}),
      },
    });
  return ops;
}

/** Typing waits a moment, so a sentence is one record and not forty. */
const patience = (key: string): number =>
  key === "at" ? 1500 : key.startsWith("v/") ? 400 : 700;

/**
 * One learner's record of one course. A change shows at once and is sent in order; the program's answer is the truth and
 * replaces what is on the screen as soon as nothing newer waits. What can't be sent is kept in this browser and sent
 * when the program can be reached again.
 */
/** `findLastIndex`, which the browsers this app allows don't all have. */
function lastIndex<T>(list: readonly T[], test: (item: T) => unknown): number {
  let index = list.length - 1;
  while (index >= 0 && !test(list[index]!)) index--;
  return index;
}

export class Learner {
  #view: LearnerView;
  #queue: Op[];
  #sending = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #due = Infinity;
  #tries = 0;
  #version = 0;
  #sent = 0;
  #listeners = new Set<() => void>();
  #assessments: ReadonlySet<string>;
  #stop: (() => void)[] = [];

  static async open(
    course: string,
    structure: ReaderStructure,
    signal?: AbortSignal,
  ): Promise<Learner> {
    return new Learner(
      course,
      structure,
      await get<Progress>(`/x/learn/${enc(course)}`, signal),
    );
  }

  private constructor(
    readonly course: string,
    readonly structure: ReaderStructure,
    progress: Progress,
  ) {
    this.#assessments = new Set(
      lessonsOf(structure).flatMap((lesson) =>
        lesson.activities
          .filter((activity) => activity.type === "assessment")
          .map((activity) => `${lesson.id}:${activity.id}`),
      ),
    );
    this.#view = { progress: this.#prepare(progress) };
    this.#queue = this.#unsent(progress);
    if (this.#queue.length) {
      this.#view = { progress: this.#replay(this.#view.progress) };
      this.#plan(0);
    }
    const flush = () => this.flush();
    const hidden = () => {
      if (document.visibilityState === "hidden") this.flush();
    };
    addEventListener("pagehide", flush);
    addEventListener("online", flush);
    document.addEventListener("visibilitychange", hidden);
    this.#stop = [
      () => removeEventListener("pagehide", flush),
      () => removeEventListener("online", flush),
      () => document.removeEventListener("visibilitychange", hidden),
      onChange((change) => {
        if (change.kind === "library" && this.#queue.length) this.#plan(0); // Theoria is back
        if (change.kind !== "learning" || change.course !== course) return;
        // This page's own writes come back as changes too.
        if (change.remote || (!this.#sending && Date.now() - this.#sent > 1000))
          void this.#reload();
      }),
    ];
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly view = (): LearnerView => this.#view;

  get percent(): number {
    return coursePercent(this.structure, this.#view.progress);
  }

  /** Takes the record as the reader changed it. */
  readonly change = (next: LearnerProgress): void => {
    const before = this.#view.progress;
    const after = refreshAllCompletion(this.structure, next) as Progress;
    const at = Date.now();
    this.#show({ ...this.#view, progress: after });
    const ops = difference(before, after, this.#assessments);
    if (!ops.length) return;
    this.#version++;
    for (const op of ops) {
      const last = lastIndex(
        this.#queue,
        (item) =>
          item.key === op.key || (item.firm && item.key.startsWith("submit ")),
      );
      // Only the newest value of a record matters, unless an attempt was made in between.
      if (
        last >= 0 &&
        this.#queue[last]!.key === op.key &&
        !this.#queue[last]!.firm
      )
        this.#queue.splice(last, 1);
      this.#queue.push({ ...op, at });
    }
    this.#remember();
    this.#plan(
      ops.some((op) => op.firm || op.key.startsWith("f/"))
        ? 0
        : Math.min(...ops.map((op) => patience(op.key))),
      true,
    );
  };

  readonly patch = (change: Partial<Progress>): void =>
    this.change({ ...this.#view.progress, ...change } as Progress);

  readonly flush = (): void => {
    if (this.#queue.length) void this.#send(true);
  };

  close(): void {
    this.flush();
    for (const stop of this.#stop) stop();
    this.#listeners.clear();
  }

  #show(view: LearnerView): void {
    this.#view = view;
    for (const listener of this.#listeners) listener();
  }

  #prepare(progress: Progress): Progress {
    let next: LearnerProgress = progress;
    for (const lesson of lessonsOf(this.structure))
      for (const activity of lesson.activities)
        next = prepareActivity(next, lesson.id, activity).state;
    return next as Progress;
  }

  /** A pause restarts with every keystroke, but nothing waits longer than five seconds. */
  #plan(wait: number, restart = false): void {
    const now = Date.now();
    const oldest = this.#queue[0]?.at ?? now;
    const due = Math.min(now + wait, Math.max(now, oldest + 5000));
    if (this.#timer !== undefined && !restart && this.#due <= due) return;
    clearTimeout(this.#timer);
    this.#due = due;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#send();
    }, due - now);
  }

  async #send(leaving = false): Promise<void> {
    if (this.#sending || !this.#queue.length) return;
    this.#sending = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const version = this.#version;
    const batch: Op[] = [];
    const set: Record<string, unknown> = {};
    let submit: string | undefined;
    for (const op of this.#queue) {
      if (submit || op.key in set) break;
      batch.push(op);
      if (op.key.startsWith("submit ")) submit = op.key.slice(7);
      else set[op.key] = op.value ?? null;
    }
    const body = { set, ...(submit ? { submit } : {}) };
    try {
      const small = leaving && JSON.stringify(body).length < 60_000;
      const progress = await post<Progress>(
        `/x/learn/${enc(this.course)}`,
        body,
        small ? { keepalive: true } : {},
      );
      this.#done(batch);
      if (this.#version === version && !this.#queue.length)
        this.#show({ progress: this.#prepare(progress) });
      else if (this.#view.unsaved)
        this.#show({ progress: this.#view.progress });
    } catch (reason) {
      if (unreachable(reason)) {
        this.#show({ ...this.#view, unsaved: explain(reason) });
        this.#sending = false;
        this.#plan(Math.min(30_000, 1000 * 2 ** this.#tries++));
        return;
      }
      // It was refused, so it would be refused again. The rest still goes out.
      this.#done(batch.length > 1 ? this.#refused(batch, reason) : batch);
      dispatchEvent(
        new CustomEvent("theoria-refused", { detail: explain(reason) }),
      );
      if (!this.#queue.length) void this.#reload();
    }
    this.#sending = false;
    if (this.#queue.length) this.#plan(0);
  }

  /** Of a refused batch, the records at fault: the one the program names, else all. */
  #refused(batch: readonly Op[], reason: unknown): readonly Op[] {
    const named =
      reason instanceof ApiError
        ? batch.filter((op) => reason.message.includes(`record ${op.key}:`))
        : [];
    return named.length ? named : batch;
  }

  #done(ops: readonly Op[]): void {
    this.#tries = 0;
    this.#sent = Date.now();
    this.#queue = this.#queue.filter((op) => !ops.includes(op));
    this.#remember();
  }

  async #reload(): Promise<void> {
    const version = this.#version;
    try {
      const progress = await get<Progress>(`/x/learn/${enc(this.course)}`);
      if (this.#version !== version || this.#queue.length || this.#sending)
        return;
      this.#show({ progress: this.#prepare(progress) });
    } catch {
      // The course was removed, or Theoria is away. What is on the screen stays.
    }
  }

  // What isn't stored yet, for the case that this page is closed or the computer goes off.

  get #slot(): string {
    return `theoria.unsent.${this.course}`;
  }

  #remember(): void {
    try {
      if (this.#queue.length)
        localStorage.setItem(this.#slot, JSON.stringify(this.#queue));
      else localStorage.removeItem(this.#slot);
    } catch {
      // Storage is blocked or full. It is still sent as long as this page is open.
    }
  }

  #unsent(progress: Progress): Op[] {
    try {
      const kept = JSON.parse(localStorage.getItem(this.#slot) ?? "[]") as Op[];
      return kept.filter((op) => {
        // Another device may have moved on since.
        const newer = progress.questions[op.key.slice(2)]?.updatedAt;
        return (
          typeof op.key === "string" &&
          !(op.key.startsWith("q/") && newer && Date.parse(newer) > op.at)
        );
      });
    } catch {
      return [];
    }
  }

  /** Shows unsent answers again after the page was reloaded without a connection to the program. */
  #replay(progress: Progress): Progress {
    const questions = { ...progress.questions };
    for (const op of this.#queue) {
      if (!op.key.startsWith("q/")) continue;
      const key = op.key.slice(2);
      const was = questions[key];
      questions[key] = {
        complete: false,
        attempts: 0,
        ...was,
        response: (op.value as { r: unknown }).r,
        correct: null,
        attempted: true,
        checked: false,
        earned: null,
        updatedAt: new Date(op.at).toISOString(),
      };
    }
    return { ...progress, questions };
  }
}
