import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const W = "apps/web/", INFO = `${W}lib/private-info.test.ts`, DEV = `${W}lib/dev-origins.test.ts`, NET = `${W}lib/net/public-fetch.test.ts`;
const run = (test) => { const { status, stdout } = spawnSync("node", ["--import", "tsx", "--test", "--test-reporter=tap", test], { encoding: "utf8" }); return { status, stdout }; };
// made up, one of each kind
const mail = ["someone", "mail.test"].join("@"), host = ["100", "101.102.103"].join("."), home = ["", "home", "someone", "x"].join("/"), windows = ["C:", "Users", "someone"].join("\\");
const end = (text) => (s) => `${s}\n${text}\n`;
const swap = (from, to) => (s) => { if (s.split(from).length !== 2) throw new Error(`not there once: ${from}`); return s.replace(from, () => to); };
const cases = [
  ["AGENTS.md", end(windows), INFO, "a folder of a person", windows], ["docs/research.md", end(mail), INFO, "a mail address", mail],
  [`${W}next.config.ts`, end(`// ${host}`), INFO, "an address in a private network", host], [NET, end(`// ${host}`), INFO, "an address in a private network", host],
  [`${W}lib/connector/protocol.test.ts`, end(`// ${home}`), INFO, "a folder of a person", home], ["examples/proposal-demo.html", end(mail), INFO, "a mail address", mail],
  [`${W}.env.example`, end(`# ${host}`), INFO, "an address in a private network", host],
  [`${W}next.config.ts`, swap('process.env.DEV_ORIGINS ?? ""', `"${["100.64", "0.1"].join(".")}"`), DEV], [`${W}next.config.ts`, swap(".filter(Boolean)", ""), DEV],
  [`${W}lib/net/public-fetch.ts`, swap('["100.64.0.0", 10]', '["100.64.0.0", 16]'), NET],
];
let red = 0;
for (const test of [INFO, DEV, NET]) { const { status } = run(test); console.log("nothing taken back:", test, status); if (status) process.exitCode = 1; }
for (const [path, change, test, kind, value] of cases) {
  const now = readFileSync(path, "utf8"); writeFileSync(path, change(now));
  const { status, stdout } = run(test); writeFileSync(path, now);
  const line = kind && change(now).split("\n").findIndex((l) => l.includes(value)) + 1;
  const ok = status !== 0 && (!kind || (stdout.includes(`${path}:${line}: ${kind}`) && !stdout.includes(value)));
  if (ok) red++; console.log(ok ? "red" : "FAIL", path, kind ?? test);
}
execFileSync("git", ["diff", "--exit-code", "--stat"], { stdio: "inherit" });
console.log(`taken back: expected ${cases.length} red, got ${red}`);
if (red !== cases.length) process.exitCode = 1;
