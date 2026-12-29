/** The appearance: Sol's, unless something else is chosen here. boot.js does the same before the first paint. */

export interface Look {
  readonly theme: "sol" | "light" | "dark";
  readonly text: "small" | "normal" | "large" | "larger";
  readonly wide: boolean;
}

/** Android's WebView gives its file picker only the first type and knows no endings, so nothing is asked for there. */
export const anyFile = /Android/.test(navigator.userAgent);

/** This page came from another of the person's devices. Sol's own addresses (/_sol/) don't exist here then. */
export const pairedPhone =
  location.hostname.endsWith(".paired-app.localhost") ||
  location.hostname.endsWith(".solnet.localhost");

const KEY = "theoria-look";
const defaults: Look = { theme: "sol", text: "normal", wide: false };

const read = <T>(key: string): Partial<T> => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<T>;
  } catch {
    return {};
  }
};

export const look = (): Look => ({ ...defaults, ...read<Look>(KEY) });

function apply(): void {
  const root = document.documentElement.dataset;
  const mine = look();
  const sol = read<{ scheme: string; density: string }>("sol-settings");
  const theme = mine.theme === "sol" ? sol.scheme : mine.theme;
  if (theme === "light" || theme === "dark") root.uiTheme = theme;
  else delete root.uiTheme;
  if (sol.density === "compact") root.uiDensity = "compact";
  else delete root.uiDensity;
  if (mine.text === "normal") delete root.readText;
  else root.readText = mine.text;
  if (mine.wide) root.readWide = "";
  else delete root.readWide;
}

export function setLook(change: Partial<Look>): Look {
  const next = { ...look(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage is blocked: it lasts until the page is closed.
  }
  apply();
  return next;
}

/** Follows Sol's appearance. A page opened from another device has no line to Sol, and then the device's own applies. */
export function followSol(): void {
  apply();
  if (pairedPhone) return;
  const source = new EventSource("/_sol/v1/events?theme=1");
  source.addEventListener("theme", (event) => {
    try {
      const { settings } = JSON.parse(event.data as string) as {
        settings?: Record<string, string>;
      };
      localStorage.setItem("sol-settings", JSON.stringify(settings ?? {}));
      apply();
    } catch {
      // Not something this version understands.
    }
  });
}
