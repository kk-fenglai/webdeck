// Temporary: takes each part out, one at a time, and expects its tests to go red. mutate.mjs <shard> <of>; shard "old" runs the new tests on the code of main.
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const W = "apps/web/", L = W + "lib/", MAIN = L + "price-before-sending.test.ts", CHARGE = L + "charging.test.ts", ERR = L + "i18n/errors.test.ts", IMG = L + "pages/images.test.ts", TURN = L + "pages/run-page-turn.test.ts";
const C = L + "charging.ts", HOME = W + "components/home/composer.tsx", PS = W + "components/page-studio.tsx", SS = W + "components/slides-studio.tsx", NOTE = W + "components/money-note.tsx";
const PAGES = W + "app/(admin)/pages/actions.ts", SLIDES = W + "app/(admin)/slides/actions.ts", BAL = W + "app/(admin)/settings/balance/";
/** number in the brief, what is taken out, file, what is there, what is put instead, the tests that must fail */
const PARTS = [
  [1, "a written page says that changes are paid", PS, "has={hasContent ? \"page\" : null}", "has={null}", [MAIN]],
  [1, "written slides say that changes are paid", SS, "has={hasContent ? \"slides\" : null}", "has={null}", [MAIN]],
  [1, "nothing of it before a first version (page)", PS, "has={hasContent ? \"page\" : null}", "has=\"page\"", [MAIN]],
  [1, "nothing of it before a first version (slides)", SS, "has={hasContent ? \"slides\" : null}", "has=\"slides\"", [MAIN]],
  [1, "slides are changed by hand for free", NOTE, "{has === \"slides\" && `", "{false && `", [MAIN]],
  [1, "a page does not say so yet", NOTE, "{has === \"slides\" && `", "{has && `", [MAIN]],
  [1, "the words change without a reload (page)", PS, "            setVersionId(payload.versionId);\n", "", [MAIN]],
  [2, "the reason comes into view", NOTE, " ref={intoView}", "", [MAIN]],
  [2, "above a keyboard", NOTE, "block: \"center\"", "block: \"nearest\"", [MAIN]],
  [2, "each press anew", NOTE, "key={presses}", "key=\"same\"", [MAIN]],
  [2, "read out", NOTE, " role=\"alert\"", "", [MAIN]],
  [2, "the reaction", NOTE, "note-warn refused", "note-warn", [MAIN]],
  [2, "a press is counted", HOME, "        setRefusals((n) => n + 1);\n", "", [MAIN]],
  [2, "a refusal the page did not know of", HOME, "refusal={tooLittle ? error : null}", "refusal={null}", [MAIN]],
  [3, "nothing is owed", NOTE, "{!short && left < to && ", "{false && ", [MAIN]],
  [3, "not with too little to start", NOTE, "{!short && left < to && ", "{left < to && ", [MAIN]],
  [3, "not at exactly the higher price", NOTE, "left < to", "left <= to", [MAIN]],
  [4, "the balance page about files", BAL + "page.tsx", "t(\"翻译、提取产品卡片、上传文件时读取文字，现在都不收费。\")", "\"\"", [MAIN]],
  [5, "only 1 switches it on", C, "process.env.BILLING_ENABLED === \"1\"", "!!process.env.BILLING_ENABLED", [CHARGE]],
  [5, "nor what reads as true", C, "process.env.BILLING_ENABLED === \"1\"", "[\"1\", \"true\"].includes(process.env.BILLING_ENABLED ?? \"\")", [CHARGE]],
  ["-", "the new words with charging off are noticed: paid", NOTE, "if (!money) return null;", "if (!money) return <p>{t(\"每次让 AI 改都会扣钱。\")}</p>;", [MAIN]],
  ["-", "the new words with charging off are noticed: free by hand", NOTE, "if (!money) return null;", "if (!money) return <p>{t(\"自己改字不花钱。\")}</p>;", [MAIN]],
  ["-", "the new words with charging off are noticed: nothing owed", NOTE, "if (!money) return null;", "if (!money) return <p>{t(\"不会欠费，余额不够付时扣到 $0 为止。\")}</p>;", [MAIN]],
];
const run = (files) => {
  const { stdout, status } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=spec", ...files], { encoding: "utf8", timeout: 240_000, env: { ...process.env, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" } });
  const lines = (stdout ?? "").split("\n"), end = lines.findIndex((l) => /failing tests/.test(l));
  return { status, red: [...new Set(lines.slice(0, end < 0 ? undefined : end).filter((l) => /^\s*✖/.test(l)).map((l) => l.trim()))], green: lines.filter((l) => /^\s*✔/.test(l)).length };
};
let missed = 0;
if (process.argv[2] === "old") {
  const changed = execSync("git -c core.quotepath=off diff --name-only --diff-filter=M 97a1f2f7 HEAD -- apps/web").toString().trim().split("\n").filter((f) => !/\.test\.ts$|test-studio/.test(f));
  spawnSync("git", ["checkout", "-q", "97a1f2f7", "--", ...changed], { stdio: "inherit" });
  for (const f of [MAIN, CHARGE]) { const r = run([f]); console.log(`\nOLD CODE ${f}: ${r.red.length} red, ${r.green} green\n  ${r.red.join("\n  ")}`); if (f === MAIN && !r.red.length) missed++; }
  process.exit(missed ? 1 : 0);
}
const [shard, of] = process.argv.slice(2).map(Number);
for (const [i, [point, name, file, from, to, tests]] of PARTS.entries()) {
  if (i % of !== shard) continue;
  const was = readFileSync(file, "utf8");
  const now = (Array.isArray(from) ? from : [[from, to]]).reduce((s, [a, b]) => { const next = s.replace(a, () => b); if (next === s) throw new Error(`${name}: nothing to take out`); return next; }, was);
  writeFileSync(file, now);
  const results = tests.map((t) => [t, run([t])]);
  writeFileSync(file, was);
  const caught = results.every(([, r]) => r.red.length > 0 && r.green > 0);
  if (!caught) missed++;
  console.log(`\n${caught ? "CAUGHT" : "MISSED"} ${point} without: ${name}\n${results.map(([t, r]) => `  ${t.split("/").at(-1)}: ${r.red.length} red, ${r.green} green\n    ${r.red.slice(0, 4).join("\n    ")}`).join("\n")}`);
}
process.exit(missed ? 1 : 0);
