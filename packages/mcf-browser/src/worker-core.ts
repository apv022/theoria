import {
  mcfCandidate,
  mcfVersions,
  mcfVersionName,
  type ValidationDiagnostic,
  type ValidationSummary,
} from "@theoria/package-model";
import { downlevel } from "mcf-npm/downlevel";
import { parseCsv } from "mcf-npm/interactive";
import type { Diagnostic, McfPackage } from "mcf-npm/model";
import { validatePackage } from "mcf-npm/package";
import {
  ArchiveSecurityError,
  createDeterministicArchive,
  extractSafeArchive,
  normalizeDirectoryFiles,
} from "./archive";
import { compileLearnerPackage, countPackage } from "./compiler";
import { packageManifestFromMcf } from "./manifest";
import type {
  EngineOperation,
  EngineProgress,
  EngineResult,
  PackageInput,
  ReaderPackage,
} from "./types";
import { isLearnerRenderable } from "./types";
import {
  clearVirtualFiles,
  mountVirtualFiles,
  readVirtualText,
  type VirtualFile,
} from "./vfs";

const buffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;

const checksum = async (bytes: Uint8Array): Promise<string> => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
};

const convertDiagnostic = (value: Diagnostic): ValidationDiagnostic => ({
  code: value.code,
  severity: value.severity,
  message: value.message,
  file: value.file,
  ...(value.location?.line === undefined ? {} : { line: value.location.line }),
  ...(value.location?.column === undefined
    ? {}
    : { column: value.location.column }),
  ...(value.object_id === undefined ? {} : { objectId: value.object_id }),
});

export { packageManifestFromMcf };

const supported = `MCF ${mcfVersions.map(mcfVersionName).join(" and the ")}`;
export const mcf10DeprecationMessage = `MCF 1.0 is no longer supported. Theoria currently supports ${supported}.`;

const declaredMcfVersion = (
  files: readonly VirtualFile[],
): string | undefined => {
  const manifest = files.find((file) => file.path === "manifest.yaml");
  if (!manifest) return undefined;
  const source = new TextDecoder().decode(manifest.bytes);
  // Only the top level: an extension can have a field of the same name.
  const match = /^mcf\s*:\s*(?:["']([^"']+)["']|([^\s#]+))/m.exec(source);
  return (match?.[1] ?? match?.[2])?.trim();
};

export const unsupportedMcfVersionReason = (
  version: string,
): string | undefined =>
  mcfVersions.some((known) => known === version)
    ? undefined
    : version === "1.0"
      ? mcf10DeprecationMessage
      : `MCF ${version} is not supported. Theoria currently supports ${supported}.`;

const unsupportedVersionResult = (
  requestId: string,
  operation: EngineOperation,
  inputName: string,
  version: string,
): EngineResult => {
  const reason =
    unsupportedMcfVersionReason(version) ?? "Unsupported MCF version.";
  return {
    requestId,
    operation,
    status: "unsupported",
    reason,
    diagnostics: [
      {
        code: "MCF_VERSION_UNSUPPORTED",
        severity: "error",
        file: inputName,
        message: reason,
      },
    ],
  };
};

const progress = (
  callback: (value: EngineProgress) => void,
  requestId: string,
  operation: EngineOperation,
  phase: EngineProgress["phase"],
  completed: number,
  message: string,
): void =>
  callback({ requestId, operation, phase, completed, total: 100, message });

/**
 * Puts the rows of a figure's data files next to the figure, as the program of the Sol app does, so
 * that a figure can be computed without the package.
 */
function addFigureRows(value: McfPackage): void {
  const file = (source: string) =>
    source.startsWith("asset:")
      ? (value.assets ?? []).find((asset) => asset.id === source.slice(6))!
          .source
      : source;
  for (const lesson of lessonsOf(value))
    for (const activity of lesson.activities)
      for (const block of activity.blocks ?? []) {
        if (block.kind !== "figure") continue;
        const read = (block.figure.datasets ?? []).filter(
          (data) => data.source,
        );
        if (read.length)
          Object.assign(block, {
            datasets: Object.fromEntries(
              read.map(({ id, source, columns }) => [
                id,
                parseCsv(readVirtualText(`/package/${file(source!)}`), columns),
              ]),
            ),
          });
      }
}

const lessonsOf = (value: McfPackage) =>
  value.kind === "course"
    ? value.chapters.flatMap((chapter) => chapter.lessons)
    : value.kind === "module"
      ? value.lessons
      : value.kind === "lesson"
        ? [value.lesson]
        : [];

let previous: Promise<unknown> = Promise.resolve();

/**
 * Runs one request after another. The package being read is mounted for the whole worker, so two at
 * the same time would read each other's files.
 */
export function executeEngineRequest(
  ...request: Parameters<typeof execute>
): Promise<EngineResult> {
  const result = previous.then(() => execute(...request));
  previous = result;
  return result;
}

async function execute(
  requestId: string,
  operation: EngineOperation,
  input: PackageInput,
  onProgress: (value: EngineProgress) => void,
  isCancelled: () => boolean = () => false,
): Promise<EngineResult> {
  try {
    progress(
      onProgress,
      requestId,
      operation,
      "importing",
      5,
      "Reading package source",
    );
    let files: readonly VirtualFile[];
    let sourceArchive: Uint8Array;
    if (input.type === "archive") {
      sourceArchive = new Uint8Array(input.bytes);
      progress(
        onProgress,
        requestId,
        operation,
        "extracting",
        15,
        "Checking archive security limits",
      );
      files = extractSafeArchive(sourceArchive);
    } else {
      files = normalizeDirectoryFiles(input.files);
      sourceArchive = createDeterministicArchive(files);
    }
    const declaredVersion = declaredMcfVersion(files);
    if (declaredVersion && unsupportedMcfVersionReason(declaredVersion)) {
      return unsupportedVersionResult(
        requestId,
        operation,
        input.name,
        declaredVersion,
      );
    }
    if (isCancelled()) return { requestId, operation, status: "cancelled" };
    mountVirtualFiles(files);
    progress(
      onProgress,
      requestId,
      operation,
      "validating",
      35,
      "Validating declared MCF version",
    );
    const result = await validatePackage("/package");
    const diagnostics = result.diagnostics.map(convertDiagnostic);
    const validation: ValidationSummary = {
      state: result.valid ? "valid" : "invalid",
      diagnostics,
      checkedAt: new Date().toISOString(),
    };
    if (!result.valid || !result.package) {
      return { requestId, operation, status: "error", diagnostics };
    }
    if (isCancelled()) return { requestId, operation, status: "cancelled" };
    addFigureRows(result.package);
    const counts = countPackage(result.package);
    const summary = {
      manifest: packageManifestFromMcf(result.package as ReaderPackage),
      lessonCount: counts.lessons,
      activityCount: counts.activities,
      questionCount: counts.questions,
      sourceChecksum: await checksum(sourceArchive),
      sourceSize: sourceArchive.byteLength,
    };
    let older: Extract<EngineResult, { status: "ok" }>["downlevel"] | undefined;
    if (operation === "downlevel") {
      if (result.package.mcf !== mcfCandidate)
        return {
          requestId,
          operation,
          status: "unsupported",
          reason: `Only the ${mcfVersionName(mcfCandidate)} can be written as MCF 1.1.`,
          diagnostics,
        };
      const written = await downlevel("/package");
      older = {
        files: [...written.files].map(([path, bytes]) => ({
          path,
          bytes: buffer(bytes),
        })),
        report: written.report,
      };
    }
    let compiledArtifact: ArrayBuffer | undefined;
    if (operation === "compile") {
      if (!isLearnerRenderable(result.package.kind)) {
        return {
          requestId,
          operation,
          status: "unsupported",
          reason: `${result.package.kind} packages validate in the browser but are not learner-renderable.`,
          diagnostics,
        };
      }
      progress(
        onProgress,
        requestId,
        operation,
        "compiling",
        70,
        "Rendering learner package",
      );
      // The compiled page has no figures. The 1.1 form of a candidate package keeps all its text.
      let page = result.package;
      let pageFiles = files;
      if (page.mcf === mcfCandidate) {
        pageFiles = [...(await downlevel("/package")).files].map(
          ([path, bytes]) => ({ path, bytes }),
        );
        mountVirtualFiles(pageFiles);
        page = (await validatePackage("/package")).package!;
      }
      const artifact = compileLearnerPackage(page, pageFiles);
      compiledArtifact = buffer(artifact);
      progress(
        onProgress,
        requestId,
        operation,
        "packaging",
        95,
        "Creating deterministic compiled ZIP",
      );
    }
    progress(onProgress, requestId, operation, "packaging", 100, "Complete");
    return {
      requestId,
      operation,
      status: "ok",
      summary,
      readerPackage: result.package as ReaderPackage,
      sourceFiles: files.map((file) => ({
        path: file.path,
        bytes: buffer(file.bytes),
      })),
      validation,
      diagnostics,
      sourceArchive: buffer(sourceArchive),
      ...(older ? { downlevel: older } : {}),
      ...(compiledArtifact === undefined ? {} : { compiledArtifact }),
    };
  } catch (error) {
    const diagnostic: ValidationDiagnostic = {
      code:
        error instanceof ArchiveSecurityError
          ? error.code
          : "MCF_BROWSER_FATAL",
      severity: "error",
      file: input.name,
      message:
        error instanceof Error
          ? error.message
          : "Unknown browser engine failure.",
    };
    return {
      requestId,
      operation,
      status: "error",
      diagnostics: [diagnostic],
      ...(error instanceof ArchiveSecurityError
        ? {}
        : { fatal: diagnostic.message }),
    };
  } finally {
    clearVirtualFiles();
  }
}
