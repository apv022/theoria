/** The page's calls to the Theoria program. It runs on this computer, or on the one Sol opened this page from. */

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** True when the program could not be asked at all, so trying again later can help. */
export const unreachable = (reason: unknown): boolean =>
  reason instanceof ApiError && (reason.status === 0 || reason.status >= 502);

export const explain = (reason: unknown): string =>
  reason instanceof Error ? reason.message : String(reason);

export async function request(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        ...(init.method && init.method !== "GET" ? { "X-Theoria": "1" } : {}),
        ...init.headers,
      },
    });
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError")
      throw reason;
    throw new ApiError(
      "unavailable",
      "Theoria can't be reached. Is Sol running?",
      0,
    );
  }
  if (response.ok) return response;
  let code = "unavailable";
  let message = response.statusText || `error ${response.status}`;
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string };
    };
    code = body.error?.code ?? code;
    message = body.error?.message ?? message;
  } catch {
    // Sol itself answered, in plain text.
    if (response.status >= 500)
      message = "Theoria isn't answering. Sol may still be starting.";
  }
  throw new ApiError(code, message, response.status);
}

const json = async <T>(path: string, init?: RequestInit): Promise<T> =>
  (await request(path, init)).json() as Promise<T>;

export const get = <T>(path: string, signal?: AbortSignal): Promise<T> =>
  json<T>(path, signal ? { signal } : {});

export const post = <T>(
  path: string,
  body: unknown = {},
  init: RequestInit = {},
): Promise<T> =>
  json<T>(path, {
    method: "POST",
    body: JSON.stringify(body),
    ...init,
    headers: { "Content-Type": "application/json" },
  });

export const put = <T>(path: string, body: BodyInit): Promise<T> =>
  json<T>(path, { method: "PUT", body });

/** Runs an action: the same one, with the same checks, as `sol do theoria.<name>`. */
export const act = <T = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown> = {},
  options: { readonly dry?: boolean } = {},
): Promise<T> =>
  post<T>(`/x/do/theoria.${name}${options.dry ? "?dry=1" : ""}`, args);

export const enc = encodeURIComponent;

export const assetUrl = (blob: string, path: string): string =>
  `/x/asset/${blob.replace(/^sha256:/, "")}?p=${enc(path)}`;

export const readUrl = (
  course: string,
  lesson?: string,
  activity?: string,
): string =>
  `/read/${enc(course)}${lesson ? `/${enc(lesson)}` : ""}${activity ? `#${enc(activity)}` : ""}`;

export async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

export interface Meta {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly version: string;
  readonly mcf: string;
  readonly language?: string;
  readonly description?: string;
  readonly authors?: readonly string[];
  readonly subjects?: readonly string[];
  readonly keywords?: readonly string[];
  readonly license?: string;
  readonly level?: string;
  readonly duration?: string;
  readonly cover?: string;
  readonly lessons: number;
  readonly activities: number;
  readonly questions: number;
  readonly size: number;
  readonly file?: string;
}

export interface CourseVersion extends Meta {
  readonly blob: string;
  readonly added: number;
}

export interface Course extends CourseVersion {
  readonly key: string;
  readonly origin: "import" | "share" | "studio";
  readonly from?: string;
  readonly updated: number;
  readonly previous?: CourseVersion;
  readonly percent: number;
  readonly lessons_done: number;
  readonly studied?: number;
  readonly started: boolean;
  readonly lesson?: string;
  readonly lesson_title?: string;
  readonly path: string;
  readonly bookmarks?: number;
  readonly to_review?: number;
  readonly problem?: string;
  readonly shared?: number;
}

export interface Share extends Meta {
  readonly direction: "in" | "out";
  readonly person: string;
  readonly name: string;
  readonly key: string;
  readonly blob: string;
  readonly at: number;
  readonly state?: "new" | "update" | "have" | "older";
}

export interface DraftRow {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly valid: string;
  readonly updated: number;
  readonly copy?: boolean;
}

export interface State {
  readonly me: { readonly name: string; readonly device: string };
  readonly version: string;
  readonly engine: string;
  readonly library: readonly Course[];
  readonly shares: readonly Share[];
  readonly drafts: readonly DraftRow[];
  readonly skipped: number;
  readonly orphans: readonly { readonly key: string; readonly title: string }[];
}

export interface Problem {
  readonly code: string;
  readonly severity: "error" | "warning" | "info";
  readonly message: string;
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly object_id?: string;
}

export interface Plan {
  readonly valid: boolean;
  readonly diagnostics: readonly Problem[];
  readonly readable: boolean;
  readonly why?: string;
  readonly course?: Meta;
  readonly does?: "add" | "update" | "same" | "back";
  readonly key?: string;
  readonly have?: Course;
  readonly kept?: number;
  readonly lost?: number;
}

export interface Mark {
  readonly id: string;
  readonly course: string;
  readonly course_title: string;
  readonly lesson: string;
  readonly activity?: string;
  readonly title: string;
  readonly quote?: string;
  readonly text?: string;
  readonly at: string;
  readonly path: string;
  readonly gone?: boolean;
}
