import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const before = (path) => execFileSync("git", ["show", `${process.env.BEFORE}:${path}`], { encoding: "utf8" });
const LICENSE = "apps/web/lib/license.test.ts", THEMES = "packages/deck/src/themes.test.ts";
const LANDING = "apps/web/components/landing/landing.tsx", DICT = "apps/web/lib/i18n/dict/landing.ts";
const run = (test) => {
  const { status, stdout } = spawnSync("node", ["--import", "tsx", "--test", "--test-reporter=tap", test], { encoding: "utf8" });
  return { status, red: [...stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith(".ts")), ran: Number(stdout.match(/^# tests (\d+)$/m)?.[1]) };
};
const swap = (from, to) => (s) => { if (s.split(from).length !== 2) throw new Error(`not there once: ${from}`); return s.replace(from, () => to); };
const lineOf = (path, words) => before(path).split("\n").find((l) => l.includes(words)) + "\n";
const OLD = "不会。Allpage 格式开源（MIT），每份方案都是一个 HTML 文件，随时可以带走。", NEW = "不会。每份方案都是一个 HTML 文件，随时可以带走，也可以用在自己的生意里。";
const THEME_LINE = "/* © 2026 Zara Zhang, MIT License, https://github.com/zarazhangrui/beautiful-html-templates */\n";
const themes = ["biennale-yellow", "blue-professional", "cartesian", "cobalt-grid", "emerald-editorial", "monochrome", "signal", "vellum"];

const cases = [
  ["LICENSE as before", "LICENSE", () => before("LICENSE"), LICENSE],
  ["LICENSE without our notice", "LICENSE", (s) => s.slice(s.indexOf("\n\n") + 2), LICENSE],
  ["one word of the official text changed", "LICENSE", swap("for any permitted purpose.  However", "for any purpose.  However"), LICENSE],
  ["package.json as before", "package.json", () => before("package.json"), LICENSE],
  ["package-lock.json as before", "package-lock.json", () => before("package-lock.json"), LICENSE],
  ["the label under the title", LANDING, swap("const FACTS = [\n", "const FACTS = [\n" + lineOf(LANDING, "开源 · MIT")), LICENSE],
  ["the answer in Chinese", LANDING, swap(NEW, OLD), LICENSE],
  ["the heading in the footer", LANDING, swap('{t("Allpage 格式")}', '{t("开源")}'), LICENSE],
  ["the labels in the footer", LANDING, swap('{t("Allpage 格式")}</h3>\n', '{t("Allpage 格式")}</h3>\n' + lineOf(LANDING, "MIT 协议")), LICENSE],
  ["the label in English", DICT, swap('  "产品特点"', lineOf(DICT, "开源 · MIT") + '  "产品特点"'), LICENSE],
  ["the answer in English only", DICT, swap("No. Every proposal is a single HTML file.", "No. The Allpage format is open source (MIT)."), LICENSE],
  ["the heading in English only", DICT, swap('"Allpage format"', '"Open source"'), LICENSE],
  ["the label in the footer in English only", DICT, swap('"Allpage format"', '"MIT licence"'), LICENSE],
  ...themes.map((t) => [`the line in ${t}`, `themes/${t}/theme.css`, swap(THEME_LINE, ""), THEMES]),
];
let ok = 0;
for (const test of [LICENSE, THEMES]) {
  const { status, ran } = run(test);
  console.log(`nothing taken back: ${test} ended with ${status}, ${ran} tests`);
  if (status !== 0 || !ran) process.exit(1);
}
for (const [name, path, change, test] of cases) {
  const now = readFileSync(path, "utf8");
  writeFileSync(path, change(now));
  if (test === THEMES) execFileSync("node", ["packages/deck/scripts/gen-runtime.mjs"], { stdio: "ignore" });
  const { status, red } = run(test);
  writeFileSync(path, now);
  if (test === THEMES) execFileSync("node", ["packages/deck/scripts/gen-runtime.mjs"], { stdio: "ignore" });
  if (status !== 0 && red.length === 1) ok++;
  console.log(status !== 0 && red.length === 1 ? "red" : "FAIL", `${name}:`, red.join(" | "));
}
execFileSync("git", ["diff", "--exit-code", "--stat"], { stdio: "inherit" });
console.log(`taken back: expected ${cases.length} red, got ${ok}`);
process.exit(ok === cases.length && cases.length === 21 ? 0 : 1);
