import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const W = "apps/web/", TEST = `${W}lib/connector/connect.test.ts`, UI = `${W}components/api-tokens.tsx`, WITH = `${W}lib/connector/connect.ts`;
const run = () => { const { status, stdout } = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", "--test-reporter=tap", TEST], { encoding: "utf8" }); return { status, why: stdout.match(/error: (?:\|-\n\s+)?(.*)/)?.[1] }; };
const swap = (from, to) => (s) => { if (s.split(from).length !== 2) throw new Error(`not there once: ${from}`); return s.replace(from, () => to); };
const cases = [
  ["the settings do not show the address", UI, swap('<code className="mt-1 block break-all text-text">{endpoint}</code>', "")],
  ["the settings show another address", `${W}app/(admin)/settings/account/page.tsx`, swap('appUrl("/api/mcp")', 'appUrl("/api/mcp/files")')],
  ["the header is not shown", UI, swap('      <Copied text={header} label={t("复制请求头")} />\n', "")],
  ["the header without Bearer", WITH, swap("Authorization: Bearer ${token}", "Authorization: ${token}")],
  ["the header under another name", WITH, swap("Authorization: Bearer", "X-Token: Bearer")],
  ["the command for Claude Code is gone", UI, swap('      <Copied text={claudeCode} label={t("复制命令")} />\n', "")],
  ["a revoked token still works", `${W}lib/api-auth.ts`, swap(", isNull(apiTokens.revokedAt)", "")],
];
const first = run(); console.log("nothing taken back:", first.status, first.why ?? ""); if (first.status) process.exitCode = 1;
let red = 0;
for (const [name, path, change] of cases) {
  const now = readFileSync(path, "utf8"); writeFileSync(path, change(now));
  const { status, why } = run(); writeFileSync(path, now);
  if (status) red++; console.log(status ? "red" : "FAIL", `${name}:`, why);
}
execFileSync("git", ["diff", "--exit-code", "--stat"], { stdio: "inherit" });
console.log(`taken back: expected ${cases.length} red, got ${red}`);
if (red !== cases.length) process.exitCode = 1;
