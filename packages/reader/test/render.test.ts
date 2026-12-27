import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type { ReaderStructure } from "../src/model";

const readerFixture = () => {
  const lesson = {
    id: "lesson",
    title: "Lesson",
    source: "chapters/one/lesson.mcf",
    activities: [],
  } as ReaderStructure["chapters"][number]["lessons"][number];
  const course = {
    id: "course",
    title: "Course",
    version: "1",
    mcf: "1.1",
    kind: "course",
    language: "en",
    chapters: [{ id: "one", title: "One", source: "", lessons: [lesson] }],
    assets: [{ id: "diagram", source: "assets/diagram.svg" }],
    rubrics: [],
    root: "",
  } as ReaderStructure;
  return { lesson, course };
};

test("rich content resolves declared assets, preserves code, and removes unsafe HTML", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://theoria.local/",
  });
  Object.defineProperty(globalThis, "window", {
    value: dom.window,
    configurable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: dom.window.document,
    configurable: true,
  });
  Object.defineProperty(globalThis, "Node", {
    value: dom.window.Node,
    configurable: true,
  });
  const { renderRichContent } = await import("../src/render");
  const { lesson, course } = readerFixture();
  const rendered = renderRichContent(
    [
      "![Diagram](asset:diagram)",
      "",
      "```mcf",
      ":::mcf-question",
      "<script>literal</script>",
      "```",
      "",
      '<img src=x onerror="globalThis.pwned=true">',
      "",
      "[remote](https://example.com)",
    ].join("\n"),
    lesson,
    course,
    (path) => (path === "assets/diagram.svg" ? "blob:safe-diagram" : undefined),
  );
  assert.match(rendered.html, /blob:safe-diagram/);
  assert.match(rendered.html, /:::mcf-question/);
  assert.doesNotMatch(rendered.html, /onerror/);
  assert.doesNotMatch(rendered.html, /<script>/);
  assert.match(rendered.html, /noopener noreferrer/);
  assert.equal(rendered.hasRemoteResources, true);
});

test("each authored TeX expression produces exactly one KaTeX root without raw TeX", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://theoria.local/",
  });
  Object.defineProperty(globalThis, "window", {
    value: dom.window,
    configurable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: dom.window.document,
    configurable: true,
  });
  Object.defineProperty(globalThis, "Node", {
    value: dom.window.Node,
    configurable: true,
  });
  const { renderRichContent } = await import("../src/render");
  const { lesson, course } = readerFixture();
  const cases = [
    ["$4^3=64$", 1],
    ["$x_1+x_2$", 1],
    ["$\\frac{1}{2}$", 1],
    ["$\\sqrt{x}$", 1],
    ["$12\\times4$", 1],
    ["$50\\%$", 1],
    ["$$\nf(x)=x^2\n$$", 1],
    ["Price: \\$5 and `code $x$`.", 0],
    ["```tex\n$x$\n```", 0],
    ["Malformed $\\frac{1}$ remains text.", 0],
    ["*Emphasis $x_1$* and $x_2$ plus $x_3$.", 3],
  ] as const;
  for (const [source, expected] of cases) {
    const rendered = renderRichContent(source, lesson, course, () => undefined);
    const container = dom.window.document.createElement("div");
    container.innerHTML = rendered.html;
    assert.equal(
      container.querySelectorAll(".katex").length,
      expected,
      `KaTeX roots for ${source}`,
    );
    assert.equal(
      container.querySelectorAll(".katex-mathml").length,
      expected,
      `accessible math nodes for ${source}`,
    );
    assert.equal(
      container.querySelectorAll('.katex-html[aria-hidden="true"]').length,
      expected,
      `visual math nodes for ${source}`,
    );
    if (expected) assert.doesNotMatch(container.textContent ?? "", /\$\$/);
  }
});

const render = async (
  source: string,
  resolveAsset: (path: string) => string | undefined = (path) => `blob:${path}`,
) => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "https://theoria.local/",
  });
  for (const name of ["document", "Node"] as const)
    Object.defineProperty(globalThis, name, {
      value: dom.window[name],
      configurable: true,
    });
  // DOMPurify is bound to the window of the first test.
  const { applyRichStyles, renderRichContent } = await import("../src/render");
  const { lesson, course } = readerFixture();
  const rendered = renderRichContent(source, lesson, course, resolveAsset);
  const container = dom.window.document.createElement("div");
  container.innerHTML = rendered.html;
  return { ...rendered, container, applyRichStyles };
};

test("formula styles wait for the CSSOM so that a strict policy can't drop them", async () => {
  const { html, container, applyRichStyles } = await render("$\\frac{a}{b}$");
  assert.doesNotMatch(html, / style=/);
  assert.match(html, /data-mcf-style="/);
  applyRichStyles(container);
  assert.equal(container.querySelector("[data-mcf-style]"), null);
  assert.ok(
    [...container.querySelectorAll<HTMLElement>("[style]")].some(
      (element) => element.style.height,
    ),
  );
});

test("course content can't restyle the page, ask for input or load other pages", async () => {
  const hostile = [
    "<style>body{display:none}</style>",
    '<form action="https://evil.example"><input name="password" type="password"><button>Sign in</button></form>',
    '<div style="position:fixed;inset:0" class="app-header" id="main">over</div>',
    '<iframe src="https://evil.example"></iframe>',
    '<a href="javascript:alert(1)">a</a> [b](javascript:alert(1)) [c](data:text/html,x)',
    '<svg><script>alert(1)</script><a xlink:href="javascript:alert(1)"><text>x</text></a><image href="https://evil.example/t.png"/></svg>',
    '<img src="x" onerror="alert(1)" style="width:9999px">',
    '<video autoplay poster="https://evil.example/p.png" src="https://evil.example/v.mp4"></video>',
    '<details open ontoggle="alert(1)"><summary>s</summary></details>',
    "<math><mtext><style><img src onerror=alert(1)></style></mtext></math>",
  ].join("\n\n");
  const { html, container } = await render(hostile);
  assert.equal(
    container.querySelector(
      "style,form,input,button,iframe,script,[style],[class='app-header'],[id],[autoplay],[poster],[onerror],[ontoggle],[action]",
    ),
    null,
    html,
  );
  assert.doesNotMatch(html, /javascript:|data:text/);
  assert.equal(container.querySelector("image")?.getAttribute("href"), null);
  for (const link of container.querySelectorAll("a[href]"))
    assert.equal(link.getAttribute("target"), "_blank");
});

test("a formula in alternative text or a title stays text", async () => {
  const { container } = await render('![Area $a<b$ "x"](d.svg "$\\"y$")');
  const image = container.querySelector("img")!;
  assert.equal(image.getAttribute("alt"), 'Area a<b "x"');
  assert.equal(container.querySelector(".katex"), null);
  assert.equal(image.getAttribute("src"), "blob:chapters/one/d.svg");
});

test("money is not a formula and a formula may wrap or hold an escaped dollar", async () => {
  const count = async (source: string) =>
    (await render(source)).container.querySelectorAll(".katex").length;
  assert.equal(await count("It costs $5 and then $10 or $20."), 0);
  assert.equal(await count("From $5 to $x$ units"), 1);
  assert.equal(await count("so $a_1 +\nb_1$ holds"), 1);
  assert.equal(await count("a $ b\n\nc $ d"), 0);
  assert.equal(await count("$\\$5 + \\$6$"), 1);
  assert.equal(await count("`a $x$\nb` and $y$"), 1);
  assert.equal(
    await count("| $|x|$ | $P(A|B)$ |\n| --- | --- |\n| 1 | 2 |"),
    2,
  );
  assert.equal(await count("1. step\n\n    ```sh\n    echo $a $b\n    ```"), 0);
  assert.equal(await count("~~~\n$x$\n```\n$y$\n~~~\n$z$"), 1);
});

test("a display formula in a quote doesn't pick up the quote's marks", async () => {
  const { container } = await render("> $$\n> a\n> = b\n> $$");
  assert.equal(
    container.querySelectorAll("blockquote .katex-display").length,
    1,
  );
  assert.doesNotMatch(container.textContent!, />/);
});

test("a formula KaTeX can't read is shown as its source with a reason", async () => {
  const { container } = await render("Bad $\\frac{1}$ <b>ok</b>");
  const code = container.querySelector("code.math-error")!;
  assert.equal(code.textContent, "\\frac{1}");
  assert.match(code.getAttribute("title")!, /could not be shown/);
});

test("raw HTML images, media syntax in code, and links between lessons work", async () => {
  const { container } = await render(
    [
      '<img src="../../assets/diagram.svg" width="300" alt="D">',
      "",
      '```\n@[audio](a.mp3 "x")\n```',
      "",
      '@[audio](a.mp3 "Tone $x$")',
      "",
      "[this lesson](lesson.mcf) [file](notes%20one.pdf) [part](#part)",
      "",
      "- [x] done",
    ].join("\n"),
  );
  assert.equal(
    container.querySelector("img")!.getAttribute("src"),
    "blob:assets/diagram.svg",
  );
  assert.match(container.querySelector("pre")!.textContent!, /@\[audio\]/);
  assert.equal(
    container.querySelector("audio")!.getAttribute("aria-label"),
    "Tone x",
  );
  const [lesson, file, part] = container.querySelectorAll("a");
  assert.equal(lesson!.getAttribute("data-mcf-lesson"), "lesson");
  assert.equal(file!.getAttribute("href"), "blob:chapters/one/notes%20one.pdf");
  assert.equal(part!.getAttribute("href"), null);
  assert.match(container.querySelector("li")!.textContent!, /☑ done/);
});
