/**
 * The package engine the shared components expect, with the Theoria program doing the work. Only bytes it doesn't have
 * yet are sent, so checking a draft after every pause in typing stays cheap, also from a phone.
 */
import { packageManifestFromMcf } from "../../../../../packages/mcf-browser/src/manifest";
import {
  createDeterministicArchive,
  extractSafeArchive,
  normalizeDirectoryFiles,
} from "../../../../../packages/mcf-browser/src/archive";
import type {
  BrowserEngineState,
  BrowserMcfEngine,
  EngineProgress,
  EngineRequest,
  EngineResult,
  PackageInput,
  ReaderPackage,
  SerializedFile,
} from "../../../../../packages/mcf-browser/src/types";
import { explain, post, put, request, sha256, type Meta, type Problem } from "../api";

export * from "../../../../../packages/mcf-browser/src/types";
export * from "../../../../../packages/mcf-browser/src/archive";
