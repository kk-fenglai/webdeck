import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const PAGE = "apps/web/app/onboarding/page.tsx", AUTHOR = "apps/web/lib/author.ts", TEST = "apps/web/lib/invites.test.ts";
const run = () => {
  const { status, stdout } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", TEST], { encoding: "utf8" });
  return { status, red: [...stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith(".ts")) };
};
const swap = (from, to) => (s) => { if (s.split(from).length !== 2) throw new Error(`not there once: ${from}`); return s.replace(from, () => to); };
const NAME = "{ org: found.org.name }";
const cases = [
  ["the heading", PAGE, swap('{org ?? "Allpage"}', "{found.org.name}")],
  ["already a member", PAGE, swap('org ? t("你已经是 {org} 的成员", { org }) : t("你已经是成员了")', `t("你已经是 {org} 的成员", ${NAME})`)],
  ["another address", PAGE, (s) => s.replace(/org \? (t\("邀请发给了[^"]*", \{ \.\.\.who, org) \}\)\s*: t\("邀请发给了[^"]*", who\)/, "$1: found.org.name })")],
  ["expired", PAGE, swap('org ? t("请联系 {org} 的管理员，重新发一次邀请。", { org }) : t("请联系邀请你的人，重新发一次邀请。")', `t("请联系 {org} 的管理员，重新发一次邀请。", ${NAME})`)],
  ["a space with a name loses it", PAGE, swap("found.org && !isUnnamed(found.org.name) ? found.org.name : null", "null as string | null")],
  ["the English name for none", AUTHOR, swap("Object.values(UNNAMED_SPACE).includes(spaceNameNow(name))", "UNNAMED_SPACE.zh === spaceNameNow(name)")],
];
const first = run(); console.log("nothing taken back:", first.status, first.red.join(" | ")); if (first.status) process.exitCode = 1;
let ok = 0;
for (const [name, path, change] of cases) {
  const now = readFileSync(path, "utf8"), then = change(now);
  if (then === now) throw new Error(`nothing changed: ${name}`);
  writeFileSync(path, then); const { status, red } = run(); writeFileSync(path, now);
  const good = status !== 0 && red.some((n) => n.startsWith("the page of an invitation")); if (good) ok++;
  console.log(good ? "red" : "FAIL", `${name}:`, red.join(" | "));
}
execFileSync("git", ["diff", "--exit-code", "--stat"], { stdio: "inherit" });
console.log(`taken back: expected ${cases.length} red, got ${ok}`);
if (ok !== cases.length) process.exitCode = 1;
