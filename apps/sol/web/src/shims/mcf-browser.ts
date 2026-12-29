/**
 * The package engine the shared components expect, with the Theoria program doing the work. Only bytes it doesn't have
 * yet are sent, so checking a draft after every pause in typing stays cheap, also from a phone.
 */
import { mcfVersions } from "@theoria/package-model";
import { packageManifestFromMcf } from "../../../../../packages/mcf-browser/src/manifest";
import {
  createDeterministicArchive,
  extractSafeArchive,
  normalizeDirectoryFiles,
} from "../../../../../packages/mcf-browser/src/archive";
import type {
  DownlevelLoss,
  BrowserEngineState,
  BrowserMcfEngine,
  EngineProgress,
  EngineRequest,
  EngineResult,
  PackageInput,
  ReaderPackage,
  SerializedFile,
} from "../../../../../packages/mcf-browser/src/types";
import {
  explain,
  post,
  put,
  request,
  sha256,
  type Meta,
  type Problem,
} from "../api";

export * from "../../../../../packages/mcf-browser/src/types";
export * from "../../../../../packages/mcf-browser/src/archive";

export { packageManifestFromMcf };

interface Answer {
  readonly valid: boolean;
  readonly diagnostics: readonly Problem[];
  readonly package: ReaderPackage | null;
  readonly meta: Meta;
  readonly archive: string;
  readonly size: number;
  readonly readable: boolean;
  readonly why?: string;
}

/** Sends the contents the program doesn't have and returns the files by hash. */
export async function keepFiles(files: readonly SerializedFile[]) {
  const listed = await Promise.all(
    files.map(async (file) => ({
      path: file.path,
      sha256: await sha256(file.bytes),
      size: file.bytes.byteLength,
      bytes: file.bytes,
    })),
  );
  const missing = new Set(
    await post<string[]>(
      "/x/missing",
      listed.map((file) => file.sha256),
    ),
  );
  for (const file of listed)
    if (missing.delete(file.sha256)) await put("/x/file", file.bytes);
  return listed;
}

export const diagnosticsOf = (problems: readonly Problem[]) =>
  problems.map(({ object_id: objectId, ...rest }) => ({
    ...rest,
    ...(objectId ? { objectId } : {}),
  }));

const buffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;

async function execute(
  request_: Extract<EngineRequest, { readonly type: "request" }>,
  progress: (value: EngineProgress) => void,
): Promise<EngineResult> {
  const { requestId, operation, input } = request_;
  progress({
    requestId,
    operation,
    phase: "validating",
    completed: 30,
    total: 100,
    message: "Checking",
  });
  try {
    let files: readonly SerializedFile[];
    let answer: Answer;
    if (input.type === "archive") {
      const { file } = await put<{ file: string }>("/x/file", input.bytes);
      answer = await post<Answer>("/x/engine", {
        name: input.name,
        archive: file,
      });
      files = answer.valid
        ? extractSafeArchive(new Uint8Array(input.bytes)).map((item) => ({
            path: item.path,
            bytes: buffer(item.bytes),
          }))
        : [];
    } else {
      files = normalizeDirectoryFiles(input.files).map((item) => ({
        path: item.path,
        bytes: buffer(item.bytes),
      }));
      const kept = await keepFiles(files);
      answer = await post<Answer>("/x/engine", {
        name: input.name,
        files: kept.map(({ path, sha256: hash, size }) => ({
          path,
          sha256: hash,
          size,
        })),
      });
    }
    const diagnostics = diagnosticsOf(answer.diagnostics);
    if (!answer.valid || !answer.package)
      return { requestId, operation, status: "error", diagnostics };
    const archive =
      input.type === "archive"
        ? input.bytes
        : await (await request(`/x/bytes/${answer.archive}`)).arrayBuffer();
    let downlevel: Extract<EngineResult, { status: "ok" }>["downlevel"];
    if (operation === "downlevel") {
      // Only what differs comes back, as base64.
      const older = await post<{
        files: Record<string, string>;
        report: DownlevelLoss[];
      }>("/x/older", { archive: answer.archive });
      const all = new Map(files.map((file) => [file.path, file.bytes]));
      for (const [path, text] of Object.entries(older.files))
        all.set(
          path,
          buffer(Uint8Array.from(atob(text), (char) => char.charCodeAt(0))),
        );
      downlevel = {
        files: [...all].map(([path, bytes]) => ({ path, bytes })),
        report: older.report,
      };
    }
    progress({
      requestId,
      operation,
      phase: "packaging",
      completed: 100,
      total: 100,
      message: "Done",
    });
    return {
      requestId,
      operation,
      status: "ok",
      summary: {
        manifest: packageManifestFromMcf(answer.package),
        lessonCount: answer.meta.lessons,
        activityCount: answer.meta.activities,
        questionCount: answer.meta.questions,
        sourceChecksum: answer.archive,
        sourceSize: answer.size,
      },
      readerPackage: answer.package,
      sourceFiles: files,
      validation: {
        state: "valid",
        diagnostics,
        checkedAt: new Date().toISOString(),
      },
      diagnostics,
      sourceArchive: archive,
      ...(downlevel ? { downlevel } : {}),
    };
  } catch (reason) {
    const code = (reason as { code?: unknown }).code;
    return {
      requestId,
      operation,
      status: "error",
      diagnostics: [
        {
          code:
            typeof code === "string" && code.startsWith("MCF_")
              ? code
              : "THEORIA_UNAVAILABLE",
          severity: "error",
          file: input.name,
          message: explain(reason),
        },
      ],
    };
  }
}

/** Named as the shared components know it. There is no worker: the program answers. */
export class WorkerMcfEngine implements BrowserMcfEngine {
  state: BrowserEngineState = {
    status: "ready",
    supportedVersions: mcfVersions,
  };
  private readonly cancelled = new Set<string>();

  initialize(): Promise<BrowserEngineState> {
    return Promise.resolve(this.state);
  }

  async execute(
    request_: Extract<EngineRequest, { readonly type: "request" }>,
    onProgress: (value: EngineProgress) => void = () => {},
  ): Promise<EngineResult> {
    const result = await execute(request_, onProgress);
    return this.cancelled.delete(request_.requestId)
      ? {
          requestId: request_.requestId,
          operation: request_.operation,
          status: "cancelled",
        }
      : result;
  }

  cancel(requestId: string): void {
    this.cancelled.add(requestId);
  }

  dispose(): void {}
}

export { createDeterministicArchive, type PackageInput };
