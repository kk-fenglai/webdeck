import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const W = "apps/web/", ALERT = `${W}lib/alert-reason.test.ts`, INVITES = `${W}lib/invites.test.ts`, WORDS = `${W}lib/words-apart-rule.test.ts`, OUTSIDE = `${W}lib/outside-text.test.ts`, FORMER = `${W}lib/former-name.test.ts`;
const run = (test) => {
  const { status, stdout } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", test], { encoding: "utf8" });
  return { status, red: [...stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map((m) => m[1]).filter((n) => !n.endsWith(".ts")) };
};
const swap = (from, to) => (s) => { if (s.split(from).length !== 2) throw new Error(`not there once: ${from}`); return s.replace(from, () => to); };
const HOOK = `${W}lib/webhook.ts`, ACTIONS = `${W}app/(admin)/settings/actions.ts`, PANEL = `${W}app/(studio)/slides/[id]/analytics-panel.tsx`, ERRORS = `${W}lib/i18n/errors.ts`, LOGIN = `${W}app/(auth)/login/page.tsx`, RULES = `${W}lint-rules.config.mjs`;
const cases = [
  ["the record shows the code", PANEL, swap("reason ? sentence(lang, msg(reason)) : n.error", "n.error"), ALERT],
  ["the reason is not known for DingTalk", HOOK, swap('type === "dingtalk" && why === DINGTALK_REFUSED ? "robot.refused" : null', "null"), ALERT],
  ["the reason is given to WeCom too", HOOK, swap('type === "dingtalk" && why === DINGTALK_REFUSED', "why === DINGTALK_REFUSED"), ALERT],
  ["the reason is given for each code of DingTalk", HOOK, swap(" && why === DINGTALK_REFUSED", ""), ALERT],
  ["a wrong address loses its sentence", HOOK, swap("why === WRONG_ADDRESS ? WRONG_ADDRESS : ", ""), ALERT],
  ["the test message does not say it", ACTIONS, swap("if (reason) redirect", "if (false) redirect"), OUTSIDE],
  ["the earlier Chinese words", ERRORS, swap("保存后到「个人账号」的「我的提醒」里点「测试」", "保存后再点「测试」"), ALERT],
  ["the earlier English words", ERRORS, swap("click Test under “My alerts” in My account", "click Test again"), ALERT],
  ["the subject of the invitation", ACTIONS, swap("${unnamed ? space : `${space} 的 Allpage`}", "${m.org.name} 的 Allpage"), INVITES],
  ["the heading of the invitation", ACTIONS, swap("加入 ${space}</h2>", "加入 ${m.org.name}</h2>"), INVITES],
  ["the plain text of the invitation", ACTIONS, swap("oneLine(space)", "oneLine(m.org.name)"), INVITES],
  ["the former names", `${W}lib/author.ts`, swap("includes(spaceNameNow(name))", "includes(name)"), FORMER],
  ["the sentences apart", LOGIN, swap('{t("发出去的方案，终于有回音了。客户一打开，你就知道他停在哪一页。")}', '{t("发出去的方案，终于有回音了。")}{t("客户一打开，你就知道他停在哪一页。")}'), WORDS],
  ["the rule is off", RULES, swap("visitorsAddressHasOnePlace, wordsStayApart]", "visitorsAddressHasOnePlace]"), WORDS],
];
let ok = 0;
for (const test of [ALERT, INVITES, WORDS, OUTSIDE, FORMER]) { const { status, red } = run(test); console.log(`nothing taken back: ${test} ended with ${status}`, red.join(" | ")); if (status) process.exitCode = 1; }
for (const [name, path, change, test] of cases) {
  const now = readFileSync(path, "utf8");
  writeFileSync(path, change(now));
  const { status, red } = run(test);
  writeFileSync(path, now);
  const good = status !== 0 && red.length > 0;
  if (good) ok++;
  console.log(good ? "red" : "FAIL", `${name}:`, red.join(" | "));
}
// the rule itself, over the whole app, with the sentences apart again
const login = readFileSync(LOGIN, "utf8");
writeFileSync(LOGIN, cases.find(([n]) => n === "the sentences apart")[2](login));
const lint = spawnSync("npm", ["run", "lint:rules", "-w", "web"], { encoding: "utf8" });
writeFileSync(LOGIN, login);
const refused = lint.status !== 0 && /words-apart/.test(lint.stdout);
console.log(refused ? "red" : "FAIL", "lint:rules with the sentences apart");
execFileSync("git", ["diff", "--exit-code", "--stat"], { stdio: "inherit" });
console.log(`taken back: expected ${cases.length + 1} red, got ${ok + Number(refused)}`);
if (ok !== cases.length || !refused) process.exitCode = 1;
