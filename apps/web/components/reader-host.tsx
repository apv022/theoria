"use client";

import type { ReaderLesson } from "@theoria/reader";
import { createContext, type ReactNode } from "react";

export interface HandedInFile {
  readonly name: string;
  readonly size: number;
  readonly type: string;
}

/**
 * What the program around the reader adds to it. The website adds nothing; the Sol app keeps the files of
 * assignments, notes, and its own way out.
 */
export interface ReaderHost {
  readonly exit?: {
    readonly href: string;
    readonly label: ReactNode;
    /** What the link is called when its label is only a sign. */
    readonly name?: string;
  };
  /** More tools beside the lesson's bookmark. */
  readonly tools?: ReactNode;
  /** Shown below the activities of a lesson. */
  readonly afterLesson?: (lesson: ReaderLesson) => ReactNode;
  /** Stores a chosen file. Without it only names and sizes are kept. */
  readonly keepFile?: (file: File) => Promise<HandedInFile>;
  readonly fileHref?: (activityKey: string, index: number) => string;
}

export const ReaderHostContext = createContext<ReaderHost>({});
