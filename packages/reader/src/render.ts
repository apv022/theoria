import DOMPurify from "dompurify";
import katex from "katex";
import { marked, Renderer } from "marked";
import { lessonsOf, type ReaderLesson, type ReaderStructure } from "./model";

export type AssetResolver = (path: string) => string | undefined;

export interface RenderedContent {
  /**
   * Safe HTML. Inline styles of formulas are in `data-mcf-style`, because a strict Content Security
   * Policy drops style attributes in inserted HTML: call `applyRichStyles` after inserting it.
   */
  readonly html: string;
  readonly hasRemoteResources: boolean;
}

const escape = (value: unknown): string =>
  String(value ?? "").replace(
    /[&<>'"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[
        character
      ]!,
  );

const normalizedPath = (value: string): string | undefined => {
  if (
    !value ||
    value.includes("\\") ||
    value.startsWith("/") ||
    /^[A-Za-z]:/.test(value)
  )
    return undefined;
  const parts: string[] = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
};

const dirname = (value: string): string =>
  value.split("/").slice(0, -1).join("/");

function resolveReference(
  source: string,
  lesson: ReaderLesson,
  course: ReaderStructure,
  resolveAsset: AssetResolver,
): { readonly url?: string; readonly remote: boolean; readonly path?: string } {
  if (/^https?:/i.test(source)) return { url: source, remote: true };
  let path = source;
  if (source.startsWith("asset:")) {
    const asset = course.assets?.find((item) => item.id === source.slice(6));
    if (!asset) return { remote: false };
    path = asset.source;
  } else {
    path = `${dirname(lesson.source)}/${source}`;
  }
  let decoded = path;
  try {
    decoded = decodeURI(path);
  } catch {
    // Not an escaped address: look it up as written.
  }
  for (const candidate of new Set([path, decoded])) {
    const normalized = normalizedPath(candidate.replace(/[?#].*$/, ""));
    if (!normalized) continue;
    const url = resolveAsset(normalized);
    if (url) return { url, remote: false, path: normalized };
    if (candidate === decoded) return { remote: false, path: normalized };
  }
  return { remote: false };
}

function youtubeVideoId(source: string): string | undefined {
  if (/^youtube:[A-Za-z0-9_-]+$/.test(source)) return source.slice(8);
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") return url.pathname.split("/").filter(Boolean)[0];
    if (
      ["youtube.com", "m.youtube.com", "youtube-nocookie.com"].includes(host)
    ) {
      if (url.pathname === "/watch")
        return url.searchParams.get("v") ?? undefined;
      return url.pathname.match(
        /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]+)/,
      )?.[1];
    }
  } catch {
    return undefined;
  }
  return undefined;
}

type Formula = { readonly source: string; readonly display: boolean };

/** Replaces every fenced code block, also inside lists and quotes, by what `keep` returns for it. */
function withoutFences(
  source: string,
  keep: (value: string) => string,
): string {
  const output: string[] = [];
  let block: string[] = [];
  let fence: string | undefined;
  for (const line of source.split("\n")) {
    if (fence) {
      block.push(line);
      const closing = /^[ \t>]*(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (
        closing &&
        closing[0] === fence[0] &&
        closing.length >= fence.length
      ) {
        output.push(keep(block.join("\n")));
        fence = undefined;
      }
      continue;
    }
    fence = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(?:(`{3,})[^`]*|(~{3,}).*)$/
      .exec(line)
      ?.slice(1)
      .find(Boolean);
    if (fence) block = [line];
    else output.push(line);
  }
  if (fence) output.push(keep(block.join("\n")));
  return output.join("\n");
}

const codeSpan = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
const media = /@\[(audio|video)\]\((\S+?)(?:\s+"([^"]*)")?\)/g;
const displayMath = /(?<!\\)\$\$((?:\\[\s\S]|[^\\])*?)\$\$/g;
// Inline math may wrap onto the next line but not past an empty one. "$5 and $10" is money: a closing
// "$" follows the formula directly and has no digit after it, unless the formula starts with a space too.
const inlineMath =
  /(?<!\\)\$(?!\$)(?:(?=\s)((?:\\[^\n]|[^\\$\n]|\n(?![ \t]*\n))+?)|((?:\\[^\n]|[^\\$\n]|\n(?![ \t]*\n))+?)(?<!\s))\$(?!\d)/g;

/** Takes code, media and TeX out of the source before Markdown can change what is in them. */
function protect(source: string): {
  readonly markdown: string;
  readonly formulas: readonly Formula[];
  readonly media: readonly (readonly [string, string, string | undefined])[];
  readonly token: string;
} {
  let token = "MCFPART";
  while (source.includes(token)) token += "X";
  const code: string[] = [];
  const formulas: Formula[] = [];
  const found: (readonly [string, string, string | undefined])[] = [];
  const keepCode = (value: string) => `${token}C${code.push(value) - 1}END`;
  const formula = (value: string, display: boolean) =>
    `${token}F${formulas.push({ source: value, display }) - 1}END`;
  const markdown = withoutFences(source, keepCode)
    .replace(codeSpan, keepCode)
    .replace(
      media,
      (_all, kind: string, target: string, label?: string) =>
        `${token}M${found.push([kind, target, label]) - 1}END`,
    )
    .replace(
      displayMath,
      (_all, value: string, offset: number, all: string) => {
        // Inside a block quote every line starts with the quote's own mark.
        const line = all.slice(all.lastIndexOf("\n", offset) + 1, offset);
        const quoted = /^[ \t]*>/.test(line);
        return formula(
          (quoted
            ? value.replace(/\n[ \t]*(?:>[ \t]?)+/g, "\n")
            : value
          ).trim(),
          true,
        );
      },
    )
    .replace(inlineMath, (_all, spaced?: string, tight?: string) =>
      formula((spaced ?? tight)!, false),
    )
    .replace(
      new RegExp(`${token}C(\\d+)END`, "g"),
      (_all, index: string) => code[Number(index)]!,
    );
  return { markdown, formulas, media: found, token };
}

function formulaHtml({ source, display }: Formula): string {
  let html: string;
  try {
    html = katex.renderToString(source, {
      displayMode: display,
      throwOnError: true,
      strict: "ignore",
      trust: false,
      // A course can't draw a rule over the whole page.
      maxSize: 50,
    });
  } catch (error) {
    const reason =
      error instanceof Error
        ? error.message.replace(/^KaTeX parse error: /, "")
        : "";
    return `<code class="math-error" title="${escape(`This formula could not be shown. ${reason}`)}">${escape(source)}</code>`;
  }
  // KaTeX escapes quotes in text, so this only matches the attributes it wrote.
  return html.replace(/ style="([^"]*)"/g, ' data-mcf-style="$1"');
}

const purify = {
  // Pages of a course are text. Anything that styles the page, asks for input or loads another page
  // could pass itself off as Theoria.
  FORBID_TAGS: [
    "style",
    "link",
    "form",
    "input",
    "button",
    "select",
    "option",
    "optgroup",
    "textarea",
    "datalist",
    "dialog",
    "iframe",
    "object",
    "embed",
    "template",
    "slot",
  ],
  FORBID_ATTR: [
    "style",
    "name",
    "autoplay",
    "autofocus",
    "tabindex",
    "popover",
    "popovertarget",
    "popovertargetaction",
    "srcset",
    "background",
    "ping",
    "action",
    "contenteditable",
    "accesskey",
  ],
  ADD_TAGS: ["audio", "video", "source", "track"],
  ALLOW_DATA_ATTR: false,
  // Web and mail addresses, declared assets, and anything without a scheme.
  ALLOWED_URI_REGEXP:
    /^(?:(?:https?|mailto|asset):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  RETURN_DOM_FRAGMENT: true as const,
};

export function renderRichContent(
  source: string,
  lesson: ReaderLesson,
  course: ReaderStructure,
  resolveAsset: AssetResolver,
): RenderedContent {
  const { markdown, formulas, media: files, token } = protect(source);
  const plain = (value: string) =>
    value
      .replace(
        new RegExp(`${token}F(\\d+)END`, "g"),
        (_all, index: string) => formulas[Number(index)]!.source,
      )
      .replace(new RegExp(`${token}M\\d+END`, "g"), "");
  const renderer = new Renderer();
  renderer.image = ({ href, title, text }) =>
    `<img src="${escape(href)}" alt="${escape(text)}"${title ? ` title="${escape(title)}"` : ""}>`;
  // The page already has its title and the activity its heading.
  renderer.heading = ({ tokens, depth }) =>
    `<h${Math.min(6, depth + 2)}>${renderer.parser.parseInline(tokens)}</h${Math.min(6, depth + 2)}>`;
  renderer.checkbox = ({ checked }) => (checked ? "☑" : "☐");
  const fragment = DOMPurify.sanitize(
    marked.parse(markdown, { async: false, gfm: true, renderer }),
    purify,
  );
  // Null only for input that is no text, which marked never returns.
  if (!fragment) return { html: "", hasRemoteResources: false };
  let hasRemoteResources = false;
  const document = fragment.ownerDocument;
  const lessonsBySource = new Map(
    lessonsOf(course).map((item) => [item.source, item.id]),
  );
  const resolve = (value: string) =>
    resolveReference(value, lesson, course, resolveAsset);

  for (const element of fragment.querySelectorAll("*")) {
    const inSvg = Boolean(element.closest("svg"));
    for (const { name, value } of [...element.attributes])
      if (value.includes(token)) element.setAttribute(name, plain(value));
    if (!inSvg) {
      element.removeAttribute("id");
      const language = /(?:^|\s)(language-[\w+#.-]+)/.exec(
        element.getAttribute("class") ?? "",
      )?.[1];
      if (language) element.setAttribute("class", language);
      else element.removeAttribute("class");
    } else element.removeAttribute("class");
    for (const attribute of ["href", "xlink:href"]) {
      const target = element.getAttribute(attribute)?.trim();
      if (target === undefined) continue;
      if (inSvg && element.tagName.toLowerCase() !== "a") {
        // <use href="#shape"> stays, everything else has to come from the package.
        if (target.startsWith("#")) continue;
        const { url, remote } = resolve(target);
        if (url && !remote) element.setAttribute(attribute, url);
        else element.removeAttribute(attribute);
        continue;
      }
      element.removeAttribute(attribute);
      element.removeAttribute("target");
      if (/^mailto:/i.test(target)) element.setAttribute("href", target);
      else if (!target.startsWith("#")) {
        const { url, remote, path } = resolve(target);
        const linked = path && lessonsBySource.get(path);
        if (linked) {
          element.setAttribute("href", "#");
          element.setAttribute("data-mcf-lesson", linked);
        } else if (url) {
          element.setAttribute("href", url);
          element.setAttribute("target", "_blank");
          element.setAttribute("rel", "noopener noreferrer");
          if (remote) hasRemoteResources = true;
        }
      }
    }
    if (inSvg) continue;
    element.removeAttribute("poster");
    const target = element.getAttribute("src")?.trim();
    if (target === undefined) continue;
    if (
      element.tagName === "IMG" &&
      /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)[;,]/i.test(target)
    )
      continue;
    const { url, remote } = resolve(target);
    if (remote) hasRemoteResources = true;
    if (url) element.setAttribute("src", url);
    else element.removeAttribute("src");
    if (element.tagName === "IMG") element.setAttribute("loading", "lazy");
    if (remote) element.setAttribute("referrerpolicy", "no-referrer");
  }

  const mediaElement = ([kind, target, label]: readonly [
    string,
    string,
    string | undefined,
  ]): Element => {
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    const link = (text: string, url: string) => {
      const anchor = document.createElement("a");
      anchor.textContent = text;
      anchor.setAttribute("href", url);
      anchor.setAttribute("target", "_blank");
      anchor.setAttribute("rel", "noopener noreferrer");
      return anchor;
    };
    const title = label?.replace(
      inlineMath,
      (_all, spaced?: string, tight?: string) => (spaced ?? tight)!,
    );
    const youtube = kind === "video" ? youtubeVideoId(target) : undefined;
    if (youtube) {
      hasRemoteResources = true;
      figure.className = "remote-media";
      caption.textContent = "Remote media — internet required.";
      figure.append(
        link(
          `Open ${title || "video"} on YouTube`,
          `https://www.youtube.com/watch?v=${encodeURIComponent(youtube)}`,
        ),
        caption,
      );
      return figure;
    }
    const { url, remote, path } = resolve(target);
    if (!url) {
      caption.textContent = `${title || `This ${kind}`} is not available in this package.`;
      figure.append(caption);
      return figure;
    }
    const player = document.createElement(kind);
    player.setAttribute("controls", "");
    player.setAttribute("preload", "metadata");
    player.setAttribute("src", url);
    if (title) player.setAttribute("aria-label", title);
    const asset = course.assets?.find((item) => item.source === path);
    const local = (value: unknown): string | undefined => {
      const reference = (value as { source?: unknown } | undefined)?.source;
      return typeof reference === "string"
        ? resolveAsset(reference)
        : undefined;
    };
    for (const item of Array.isArray(asset?.captions) ? asset.captions : []) {
      const track = local(item);
      if (!track) continue;
      const { kind: use, language } = item as Record<string, string>;
      const element = document.createElement("track");
      element.setAttribute("kind", String(use));
      element.setAttribute("srclang", String(language));
      element.setAttribute("label", String(language));
      element.setAttribute("src", track);
      player.append(element);
    }
    figure.append(player);
    if (title) caption.append(title);
    if (remote) {
      hasRemoteResources = true;
      caption.append(" Remote media — internet required and is not cached.");
    }
    for (const [text, reference] of [
      ["Transcript", asset?.transcript],
      ["Audio description", asset?.audio_description],
    ] as const) {
      const extra = local(reference);
      if (extra) caption.append(" ", link(text, extra));
    }
    if (caption.childNodes.length) figure.append(caption);
    return figure;
  };

  const walker = document.createTreeWalker(fragment, 4 /* text */);
  const texts: Text[] = [];
  while (walker.nextNode())
    if (walker.currentNode.nodeValue!.includes(token))
      texts.push(walker.currentNode as Text);
  for (const text of texts) {
    const pieces = text.data.split(new RegExp(`${token}([FM]\\d+)END`));
    const nodes = pieces.flatMap((piece, index): (Node | string)[] => {
      if (index % 2 === 0) return piece ? [piece] : [];
      const position = Number(piece.slice(1));
      if (piece[0] === "M") return [mediaElement(files[position]!)];
      const holder = document.createElement("template");
      holder.innerHTML = formulaHtml(formulas[position]!);
      return [...holder.content.childNodes];
    });
    const parent = text.parentElement;
    // A formula or a player on a line of its own is a block, not a sentence.
    if (
      parent?.tagName === "P" &&
      nodes.length === 1 &&
      parent.childNodes.length === 1 &&
      (nodes[0] as Element).tagName === "FIGURE"
    )
      parent.replaceWith(...nodes);
    else text.replaceWith(...nodes);
  }
  for (const table of fragment.querySelectorAll("table")) {
    const box = document.createElement("div");
    box.className = "table-scroll";
    // Scrolls inside its own box, so the keyboard has to be able to reach it.
    box.setAttribute("tabindex", "0");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Table");
    table.replaceWith(box);
    box.append(table);
  }

  const container = document.createElement("div");
  container.append(fragment);
  return { html: container.innerHTML, hasRemoteResources };
}

/** Applies formula styles through the CSSOM, which a strict Content Security Policy allows. */
export function applyRichStyles(root: ParentNode): void {
  for (const element of root.querySelectorAll<HTMLElement>(
    "[data-mcf-style]",
  )) {
    for (const declaration of element
      .getAttribute("data-mcf-style")!
      .split(";")) {
      const colon = declaration.indexOf(":");
      if (colon > 0)
        element.style.setProperty(
          declaration.slice(0, colon).trim(),
          declaration.slice(colon + 1).trim(),
        );
    }
    element.removeAttribute("data-mcf-style");
  }
}
