// Writes a generated course for performance and layout checks: node scripts/large-course.mjs out.mcf.zip
// 40 lessons in 8 chapters, 320 questions of every kind, long formulas, wide tables, code and a figure per lesson.
import { writeFile } from "node:fs/promises";
import { zipSync } from "fflate";

const encoder = new TextEncoder();
const files = {};
const put = (path, text) => {
  files[path] = encoder.encode(text);
};
const times = (length, make) => Array.from({ length }, (_, i) => make(i));
const fence = "`".repeat(3);
const question = (lines) =>
  [`${fence}mcf-question`, ...lines, fence, ""].join("\n");
const activity = (header, body) =>
  [":::mcf-activity", ...header, ":::", "", ...body, ":::mcf-end", ""].join(
    "\n",
  );
const long = String.raw`\int_0^{\infty} \frac{x^{s-1}}{e^x-1}\,dx = \Gamma(s)\zeta(s) = \left(\sum_{n=1}^{\infty}\frac{1}{n^s}\right)\int_0^{\infty}t^{s-1}e^{-t}\,dt \quad\text{for every } s \text{ with real part above } 1`;

const lessonSource = (n, id) => {
  // Stays inside the chapter: a link to a file that is missing is an error.
  const next = `lesson-${String(n % 5 ? n + 1 : n - 1).padStart(2, "0")}`;
  const reading = times(12, (i) =>
    [
      `### Step ${i + 1}`,
      "",
      String.raw`For $a_${i} = \frac{${n}}{${i + 1}}$ the partial sums satisfy $\left|S_n - S\right| \le \frac{M}{n^{${i + 1}}}$, so the error can be **bounded** before anything is computed. See [a neighbouring lesson](${next}.mcf).`,
      "",
      `$$${long}$$`,
      "",
    ].join("\n"),
  );
  const table = [
    `| Quantity | Symbol | Value for $n=${n}$ | Bound $\\left|R_n\\right|$ | Unit | Remark |`,
    "|---|---|---|---|---|---|",
    ...times(
      6,
      (i) =>
        String.raw`| Remainder after ${i + 1} terms | $R_{${i + 1}}$ | $${(n / (i + 1)).toFixed(4)}\times10^{-${i}}$ | $\frac{1}{${(i + 1) ** 2}}$ | m/s² | measured twice, then averaged |`,
    ),
    "",
  ];
  return [
    "---",
    `id: ${id}`,
    `title: "Lesson ${n}: series, limits and tables"`,
    `description: "What a learner can do after lesson ${n}."`,
    "---",
    "",
    activity(
      ["type: notes", `id: ${id}-notes`, `title: "Reading ${n}"`],
      [
        ...reading,
        ...table,
        `![Curve ${n} oscillates between fixed bounds](../../../assets/images/figure-${n}.svg)`,
        "",
        `${fence}python`,
        "def partial_sum(terms):  # long enough to need scrolling inside its own box on every phone there is",
        `    return sum(${n} / k**2 for k in range(1, terms + 1))`,
        fence,
        "",
      ],
    ),
    activity(
      ["type: practice", `id: ${id}-practice`, `title: "Practice ${n}"`],
      [
        "First decide what kind of series this is.",
        "",
        question([
          `id: ${id}-q1`,
          "type: multiple_choice",
          String.raw`prompt: "Does $\\sum \\frac{${n}}{k^2}$ converge?"`,
          "options:",
          String.raw`  - {id: "yes", text: "Yes, by comparison with $\\sum 1/k^2$", feedback: "Right."}`,
          '  - {id: "no", text: "No"}',
          'answer: "yes"',
          'hint: "Compare it with a $p$-series."',
          `explanation: "It is ${n} times a convergent series."`,
        ]),
        "Now put numbers to it.",
        "",
        question([
          `id: ${id}-q2`,
          "type: numeric",
          `prompt: "What is ${n} + 1.5?"`,
          `answer: ${n + 1.5}`,
          "tolerance: 0.1",
          "unit: m/s",
        ]),
        question([
          `id: ${id}-q3`,
          "type: multiple_select",
          'prompt: "Which are even?"',
          'options: [{id: a, text: "2"}, {id: b, text: "4"}, {id: c, text: "5"}]',
          "answer: [a, b]",
          "scoring: partial",
        ]),
        "Then connect the ideas.",
        "",
        question([
          `id: ${id}-q4`,
          "type: matching",
          'prompt: "Match each test with what it needs."',
          'premises: [{id: p1, text: "Ratio test"}, {id: p2, text: "Integral test"}]',
          'responses: [{id: r1, text: "A limit of $a_{n+1}/a_n$"}, {id: r2, text: "A decreasing function"}]',
          "answer: {p1: r1, p2: r2}",
        ]),
        question([
          `id: ${id}-q5`,
          "type: ordering",
          'prompt: "Order the steps."',
          'items: [{id: one, text: "Bound the terms"}, {id: two, text: "Compare"}, {id: three, text: "Conclude"}]',
          "answer: [one, two, three]",
        ]),
      ],
    ),
    activity(
      [
        "type: assessment",
        `id: ${id}-check`,
        `title: "Check ${n}"`,
        "passing_score: 0.5",
      ],
      [
        question([
          `id: ${id}-q6`,
          "type: true_false",
          'prompt: "Every convergent series has terms that tend to $0$."',
          "answer: true",
        ]),
        question([
          `id: ${id}-q7`,
          "type: short_answer",
          String.raw`prompt: "Name the series $\\sum 1/k$."`,
          'answers: ["harmonic", "harmonic series"]',
        ]),
        question([
          `id: ${id}-q8`,
          "type: open_response",
          'prompt: "What surprised you?"',
          "minimum_words: 3",
        ]),
      ],
    ),
  ].join("\n");
};

const chapters = [];
for (let c = 1; c <= 8; c++) {
  const lessons = [];
  for (let l = 1; l <= 5; l++) {
    const n = (c - 1) * 5 + l;
    const id = `lesson-${String(n).padStart(2, "0")}`;
    lessons.push(`  - lessons/${id}.mcf`);
    const curve = times(
      300,
      (i) => `L${10 + i * 2} ${(120 + 90 * Math.sin((i * n) / 40)).toFixed(1)}`,
    );
    put(
      `assets/images/figure-${n}.svg`,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 240" role="img"><title>Curve ${n}</title><path d="M10 120 ${curve.join(" ")}" fill="none" stroke="#526b54" stroke-width="3"/></svg>`,
    );
    put(`chapters/chapter-${c}/lessons/${id}.mcf`, lessonSource(n, id));
  }
  put(
    `chapters/chapter-${c}/chapter.yaml`,
    [
      `id: chapter-${c}`,
      `title: "Chapter ${c}: a title that says what it is about"`,
      "lessons:",
      ...lessons,
      "",
    ].join("\n"),
  );
  chapters.push(`  - source: chapters/chapter-${c}`);
}
put(
  "manifest.yaml",
  [
    'mcf: "1.1"',
    "kind: course",
    "id: large-course",
    'title: "A large generated course"',
    "language: en",
    'version: "1.0.0"',
    "license: CC0-1.0",
    "chapters:",
    ...chapters,
    "",
  ].join("\n"),
);
const target = process.argv[2];
if (!target) throw new Error("Say where to write the archive.");
await writeFile(target, zipSync(files, { level: 6 }));
console.log(`${target}: 40 lessons, 320 questions`);
