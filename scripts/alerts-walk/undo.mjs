// Temporary: takes back one part of the change at a time; the test has to go red each time. Each on a copy of its own, two at once.
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const TEST = "apps/web/lib/alert-reason.test.ts", RECORD = "apps/web/app/(studio)/slides/[id]/alert-record.tsx", DATA = "apps/web/lib/analytics.ts";
const cases = [
  ["nothing"],
  ["the record on the free page", "apps/web/app/(studio)/pages/[id]/analytics-panel.tsx", "      <AlertRecord publicationId={pub.id} />\n", ""],
  ["the record on the slides", "apps/web/app/(studio)/slides/[id]/analytics-panel.tsx", "      <AlertRecord publicationId={pub.id} />\n", ""],
  ["reading only the columns that are shown", DATA, "id: notifications.id, kind: notifications.kind,", "id: notifications.id, target: notifications.target, kind: notifications.kind,"],
  ["showing only known reasons", DATA, "error: shownReason(a.error)", "error: a.error"],
  ["the words when there is none", RECORD, '{t("暂无")}', ""],
  ["the words for too many", RECORD, 't("一小时内提醒太多，没有发送")', 't("已合并")'],
  ["the sentence for a robot's reason", RECORD, "reason ? sentence(lang, msg(reason)) : n.error", "n.error"],
];
const here = process.cwd(), home = mkdtempSync(`${tmpdir()}/undo-`);
async function run([name, path, from, to], i) {
  const at = `${home}/${i}`;
  for (const dir of ["apps", "packages", "scripts", "package.json", "tsconfig.json"]) try { cpSync(`${here}/${dir}`, `${at}/${dir}`, { recursive: true, filter: (f) => !/\/(node_modules|\.next)$/.test(f) }); } catch (e) { if (e.code !== "ENOENT") throw e; }
  cpSync(`${here}/node_modules/@webdeck`, `${at}/node_modules/@webdeck`, { recursive: true, verbatimSymlinks: true });
  const { readdirSync } = await import("node:fs");
  for (const e of readdirSync(`${here}/node_modules`)) if (e !== "@webdeck" && e !== "web") symlinkSync(`${here}/node_modules/${e}`, `${at}/node_modules/${e}`);
  symlinkSync("../apps/web", `${at}/node_modules/web`);
  if (path) {
    const now = readFileSync(`${at}/${path}`, "utf8");
    if (now.split(from).length !== 2) throw new Error(`not there once: ${from}`);
    writeFileSync(`${at}/${path}`, now.replace(from, () => to));
  }
  let out = "";
  const child = spawn("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", TEST], { cwd: at, env: { ...process.env, TSX_TSCONFIG_PATH: `${at}/apps/web/tsconfig.json` } });
  child.stdout.on("data", (d) => { out += d; });
  const code = await new Promise((r) => child.on("close", r));
  const red = [...out.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith(".ts"));
  const good = path ? code !== 0 && red.length > 0 : code === 0 && /^# pass 6$/m.test(out);
  console.log(`${good ? "ok  " : "FAIL"} taken back: ${name}: ${red.length ? `red: ${red.join(" | ")}` : `green, ended with ${code}`}`);
  if (!good) console.log(out.slice(-1500));
  return good;
}
const queue = cases.map((c, i) => [c, i]);
let ok = 0;
await Promise.all([0, 1].map(async () => { for (let next; (next = queue.shift());) if (await run(...next)) ok++; }));
console.log(`taken back: expected ${cases.length}, right ${ok}`);
process.exit(ok === cases.length ? 0 : 1);
