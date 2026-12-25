import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const PAGE = "apps/web/app/onboarding/page.tsx", AUTHOR = "apps/web/lib/author.ts", TEST = "apps/web/lib/invites.test.ts", LINKS = "apps/web/lib/unnamed-space.test.ts",
  GATE = "apps/web/lib/gate.ts", ROUTE = "apps/web/app/p/[slug]/route.ts", PUBLISH = "apps/web/lib/publish.ts", HTML = "apps/web/lib/public-html.ts", RULES = "apps/web/lint-rules.config.mjs";
const run = (test = TEST) => {
  const { status, stdout } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", test], { encoding: "utf8" });
  return { status, red: [...stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith(".ts")) };
};
const swap = (from, to) => (s) => { if (s.split(from).length !== 2) throw new Error(`not there once: ${from}`); return s.replace(from, () => to); };
const NAME = "{ org: found.org.name }";
const cases = [
  ["the heading", PAGE, swap('{org ?? "Allpage"}', "{found.org.name}")],
  ["already a member", PAGE, swap('org ? t("你已经是 {org} 的成员", { org }) : t("你已经是成员了")', `t("你已经是 {org} 的成员", ${NAME})`)],
  ["another address", PAGE, (s) => s.replace(/org \? (t\("邀请发给了[^"]*", \{ \.\.\.who, org) \}\)\s*: t\("邀请发给了[^"]*", who\)/, "$1: found.org.name })")],
  ["expired", PAGE, swap('org ? t("请联系 {org} 的管理员，重新发一次邀请。", { org }) : t("请联系邀请你的人，重新发一次邀请。")', `t("请联系 {org} 的管理员，重新发一次邀请。", ${NAME})`)],
  ["a space with a name loses it", PAGE, swap("found.org && givenName(found.org)", "null as string | null")],
  ["the English name for none", AUTHOR, swap("Object.values(UNNAMED_SPACE).includes(spaceNameNow(name))", "UNNAMED_SPACE.zh === spaceNameNow(name)")],
  ["who a page is from", AUTHOR, swap("org.brand.companyName || givenName(org);", "org.brand.companyName || org.name;"), LINKS, 4],
  ["the pages before the content", ROUTE, swap("senderOf(org)", "(org.brand.companyName || org.name)"), LINKS, 1],
  ["their heading", GATE, swap('company ?? "Allpage"', 'company ?? "Allpage 用户"'), LINKS, 1],
  ["who gets the address", GATE, swap("的人和他的团队，", "的人，"), LINKS, 1],
  ["the public name first", AUTHOR, swap("org.brand.companyName || givenName(org);", "givenName(org) || (org.brand.companyName ?? null);"), LINKS, 1],
  ["the preview of a link", PUBLISH, swap('const company = senderOf(org) ?? "Allpage";', "const company = org.brand.companyName || org.name;"), LINKS, 1],
  ["a preview stored before", HTML, swap('isUnnamed(from) ? "Allpage" : from', "from"), LINKS, 1],
  ["a title for want of one", PUBLISH, swap('senderOf(row.org) ?? "Allpage"', "(row.org.brand.companyName || row.org.name)"), LINKS, 1],
  ["a company without a name, to the AI", AUTHOR, swap("org.settings.personalOf ? null : senderOf(org)", "org.settings.personalOf ? null : (org.brand.companyName || org.name)"), LINKS, 1],
  ["the rule", RULES, swap("productHasOneName, senderHasOnePlace,", "productHasOneName,"), LINKS, 1],
];
for (const t of [TEST, LINKS]) { const first = run(t); console.log("nothing taken back:", t, first.status, first.red.join(" | ")); if (first.status) process.exitCode = 1; }
let ok = 0;
for (const [name, path, change, test = TEST, least] of cases) {
  const now = readFileSync(path, "utf8"), then = change(now);
  if (then === now) throw new Error(`nothing changed: ${name}`);
  writeFileSync(path, then); const { status, red } = run(test); writeFileSync(path, now);
  const good = status !== 0 && (least ? red.length >= least : red.some((n) => n.startsWith("the page of an invitation"))); if (good) ok++;
  console.log(good ? "red" : "FAIL", `${name}:`, red.join(" | "));
}
execFileSync("git", ["diff", "--exit-code", "--stat"], { stdio: "inherit" });
console.log(`taken back: expected ${cases.length} red, got ${ok}`);
if (ok !== cases.length) process.exitCode = 1;
