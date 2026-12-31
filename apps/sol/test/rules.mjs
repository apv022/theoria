// The page (packages/reader, TypeScript) and the program (internal/learn, Go) work out the same verdicts, scores and
// completion. Random answers to every question of every course, given to both.
//   node --import tsx apps/sol/test/rules.mjs      COURSES=/folder/with/*.mcf.zip   SEED=1
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  checkQuestion,
  coursePercent,
  lessonsOf,
  prepareActivity,
  recordResponse,
  refreshAllCompletion,
  submitAssessment,
  toReaderStructure,
} from "../../../packages/reader/src/index.ts";
import { answers, fixture, testdata, zipSync } from "./course.mjs";
import { equal, startSols, steps } from "./stage.mjs";

const stage = startSols();
const { step, finish } = steps();
let seed = Number(process.env.SEED ?? 1);
const random = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pickOne = (list) => list[Math.floor(random() * list.length)];

/** Something a person could leave in this question: right, wrong, half done or nothing. */
function anything(q) {
  const [right, wrong] = answers(q);
  const some = (list) =>
    list.map((item) => item.id).filter(() => random() < 0.5);
  switch (q.type) {
    case "multiple_select":
      return pickOne([right, wrong, some(q.options), []]);
    case "matching":
      return pickOne([
        right,
        wrong,
        Object.fromEntries(Object.entries(right).filter(() => random() < 0.6)),
      ]);
    case "ordering":
      return pickOne([right, wrong, [...right].sort(() => random() - 0.5)]);
    case "numeric":
      return pickOne([
        right,
        wrong,
        "",
        "1e3",
        String(Number(right) * 1.001),
        String(Number(right) * 1.04),
        "abc",
      ]);
    case "short_answer":
      return pickOne([right, wrong, "", ` ${right.toUpperCase()} `]);
    case "multiple_choice":
    case "true_false":
      return pickOne([right, wrong]);
    case "expression":
      return pickOne([
        right,
        wrong,
        "",
        "2*(",
        "unknown + 1",
        `${right} + 0`,
        String(q.feedback_cases?.[0]?.answer ?? 1),
      ]);
    case "matrix":
      return pickOne([
        right,
        wrong,
        right.map((row) => row.map((entry) => (random() < 0.5 ? entry : null))),
        right.map((row) => row.map((entry) => (random() < 0.7 ? entry : "7/"))),
        right.map((row) => row.map((entry) => (random() < 0.7 ? entry : 41))),
      ]);
    case "manipulative":
      return pickOne([
        right,
        wrong,
        Object.fromEntries(Object.entries(right).filter(() => random() < 0.6)),
      ]);
    case "observation":
      return pickOne([right, wrong, [...right, ...wrong], []]);
    case "code":
      return pickOne([right, wrong, `${wrong}  \n`, " "]);
    default:
      return pickOne([right, "Too short.", right.slice(0, right.length >> 1)]);
  }
}

try {
  const ada = await stage.device("Ada");
  await ada.install();
  const folder = process.env.COURSES;
  const files = folder
    ? fs
        .readdirSync(folder)
        .filter((name) => name.endsWith(".mcf.zip"))
        .map((name) => path.join(folder, name))
    : [];
  fs.writeFileSync(
    path.join(ada.dir, "showcase.mcf.zip"),
    zipSync(testdata("feature-showcase")),
  );
  const candidates = ["interactive-showcase", "new-questions-1.2"].map(
    (name) => {
      const file = path.join(ada.dir, `${name}.mcf.zip`);
      fs.writeFileSync(file, zipSync(fixture(name)));
      return file;
    },
  );
  for (const file of [
    path.join(ada.dir, "showcase.mcf.zip"),
    ...candidates,
    ...files,
  ])
    await ada.do("import", "--path", file);
  const base = new URL(await ada.open());
  const ask = (method, where, body) =>
    new Promise((done, failed) => {
      const request = http.request(
        {
          host: "127.0.0.1",
          port: base.port,
          method,
          path: where,
          headers: {
            host: base.host,
            origin: base.origin,
            "X-Theoria": "1",
            "Content-Type": "application/json",
          },
        },
        (answer) => {
          let text = "";
          answer
            .on("data", (part) => (text += part))
            .on("end", () => {
              if (answer.statusCode === 200) done(JSON.parse(text));
              else failed(new Error(`${where}: ${answer.statusCode} ${text}`));
            });
        },
      );
      request.on("error", failed);
      request.end(body && JSON.stringify(body));
    });
  const question = ({
    response,
    complete,
    correct,
    checked,
    earned,
    attempts,
  }) => ({
    // The program keeps the fields of an answer in another order.
    response: JSON.parse(JSON.stringify(response), (_, item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort())
        : item,
    ),
    complete,
    correct,
    checked,
    earned,
    attempts,
  });
  const assessment = ({
    submitted,
    score,
    possible,
    passed,
    pendingManual,
    automatic,
    attempts,
  }) => ({
    submitted,
    score,
    possible,
    passed,
    pendingManual,
    automatic,
    attempts,
  });
  const only = (record, shape) =>
    Object.fromEntries(
      Object.entries(record)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, value]) => [key, shape ? shape(value) : value]),
    );

  for (const { key } of await ada.do("library"))
    await step(key, async () => {
      const course = toReaderStructure(await ask("GET", `/x/course/${key}`));
      let page = refreshAllCompletion(
        course,
        await ask("GET", `/x/learn/${key}`),
      );
      let given = 0;
      let submitted = 0;
      for (let round = 0; round < 2; round++)
        for (const lesson of lessonsOf(course))
          for (const activity of lesson.activities) {
            if (!activity.questions.length) continue;
            const prepared = prepareActivity(page, lesson.id, activity);
            page = prepared.state;
            const set = {};
            for (const q of prepared.questions) {
              if (random() < 0.1) continue; // left alone
              const response = random() < 0.6 ? answers(q)[0] : anything(q);
              // A page only sends an answer that changed.
              const before =
                page.questions[`${lesson.id}:${activity.id}:${q.id}`]?.response;
              if (JSON.stringify(before) === JSON.stringify(response)) continue;
              page = recordResponse(page, lesson.id, activity, q, response);
              const check = activity.type !== "assessment" && random() < 0.8;
              if (check)
                page = checkQuestion(page, lesson.id, activity, q).state;
              set[`q/${lesson.id}:${activity.id}:${q.id}`] = {
                r: response,
                ...(check ? { check } : {}),
              };
              given++;
            }
            let submit;
            if (activity.type === "assessment") {
              submit = `${lesson.id}:${activity.id}`;
              const done = submitAssessment(page, course, lesson, activity);
              page = done.state;
              if (done.outcome.status === "submitted") submitted++;
            }
            const program = await ask("POST", `/x/learn/${key}`, {
              set,
              submit,
            });
            const at = `${lesson.id}/${activity.id}, round ${round + 1}`;
            const mine = (record) =>
              Object.fromEntries(
                Object.entries(record).filter(([id]) =>
                  id.startsWith(`${lesson.id}:${activity.id}`),
                ),
              );
            equal(
              only(mine(program.questions), question),
              only(mine(page.questions), question),
              `questions of ${at}`,
            );
            equal(
              only(mine(program.assessments), assessment),
              only(mine(page.assessments), assessment),
              `assessment ${at}`,
            );
          }
      const program = await ask("GET", `/x/learn/${key}`);
      const all = refreshAllCompletion(course, page);
      equal(only(program.activities), only(all.activities), "activities");
      equal(only(program.lessons), only(all.lessons), "lessons");
      equal(program.percent, coursePercent(course, all), "percent");
      console.log(
        `     ${given} answers, ${submitted} assessments submitted, ${program.percent}%`,
      );
    });
} finally {
  await stage.stop();
}
process.exit(finish());
