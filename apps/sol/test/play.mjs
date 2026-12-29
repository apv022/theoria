// A disposable Sol with Theoria in it, to look at by hand: node apps/sol/test/play.mjs [course.mcf.zip ...]
import path from "node:path";
import { startSols } from "./stage.mjs";

const stage = startSols();
const sol = await stage.device(process.env.NAME ?? "Ada");
await sol.install();
for (const file of process.argv.slice(2))
  await sol.do("import", "--path", path.resolve(file));
console.log(
  JSON.stringify({
    dir: sol.dir,
    pid: sol.process.pid,
    url: await sol.open(),
  }),
);
console.log(`Stop it with Ctrl-C. ${stage.root} is deleted then.`);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => void stage.stop().then(() => process.exit(0)));
setInterval(() => {}, 1 << 30);
