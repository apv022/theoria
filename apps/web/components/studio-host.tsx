"use client";

import type { EngineResult } from "@theoria/mcf-browser";
import type { PackageDraft } from "@theoria/package-model";
import { createContext, type ComponentType } from "react";

export interface StudioPreviewProps {
  readonly draft: PackageDraft;
  /** Reads the draft as it is now through the package engine. */
  readonly inspect: () => Promise<EngineResult>;
}

/** What the program around the Studio does its own way. The website does nothing here. */
export interface StudioHost {
  /** Shows the draft in the reader without building an artifact first. */
  readonly Preview?: ComponentType<StudioPreviewProps>;
  /** Gives a file to the person. Without it the browser saves it from the page. */
  readonly saveFile?: (file: Blob, name: string) => void;
  /** Names for the panels, where another word fits better. */
  readonly panelNames?: Readonly<
    Partial<Record<PackageDraft["editor"]["section"], string>>
  >;
}

export const StudioHostContext = createContext<StudioHost>({});
