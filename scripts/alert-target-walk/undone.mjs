// Takes each change back, one at a time, and expects its test to fail: on an assertion or, for the first, on the error it is about.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const web = "apps/web/";
const migration = `drizzle/${readdirSync(`${web}drizzle`).find((f) => f.endsWith("_alert_target.sql"))}`;
const CASES = [
  ["the sign-in is taken for granted", "app/(admin)/settings/token-actions.ts", (s) => s.replace("user = await currentUser();", "user = (await currentUser())!;").replace(/ {2}if \(!user\).*\n/, ""), "signup-proof", "a token asked for", /Cannot read properties of null/],
  ["more than the name is recorded", "lib/webhook.ts", (s) => s.replace('(isRobot(type) ? NAMES[type] : "群机器人")', "`${type} host`"), "outside-text", "the record of an alert names", /ERR_ASSERTION/],
  ["the migration does nothing", migration, () => "select 1;", "db/alert-target", "each robot's record", /ERR_ASSERTION/],
  ["the migration takes mail too", migration, (s) => s.replace("NOT IN ('email', '-')", "<> '-'"), "db/alert-target", "each robot's record", /ERR_ASSERTION/],
  ["the migration keeps any reason", migration, (s) => s.replace(/UPDATE "notifications" SET "error"[^;]*;/, "select 1;"), "db/alert-target", "only known reasons are kept", /ERR_ASSERTION/],
  ["the page knows a reason more than the migration", "lib/alert-reasons.ts", (s) => s.replace("(too-many|", "(too-many|new|"), "db/alert-target", "the migration knows the same", /ERR_ASSERTION/],
  ["a migration is earlier than the last", "drizzle/meta/_journal.json", (s) => { const j = JSON.parse(s); j.entries.at(-1).when = j.entries.at(-2).when - 1; return JSON.stringify(j); }, "db/migrations", "every migration", /ERR_ASSERTION/],
  ["any reason is read", "lib/analytics.ts", (s) => s.replace("shownReason(a.error)", "a.error"), "alert-reason", "only a known reason", /ERR_ASSERTION/],
  ["the whole row is read", "lib/analytics.ts", (s) => s.replace(/db\.select\(\{\s+id: notifications\.id[^}]*\}\)/, "db.select()"), "alert-reason", "only a known reason", /ERR_ASSERTION/],
  ["any reason is recorded", "lib/notify.ts", (s) => s.replace("notSent: alertReason", "notSent: (why) => why"), "mail-callers", "the record of a", /ERR_ASSERTION/],
];
let wrong = 0;
for (const [name, file, undo, test, pattern, why] of CASES) {
  const path = web + file, good = readFileSync(path, "utf8"), bad = undo(good);
  if (bad === good) { console.log(`NOT CHANGED  ${name}`); wrong++; continue; }
  writeFileSync(path, bad);
  const r = spawnSync("node", ["--no-wasm-code-gc", "--import", "tsx", "--test", `--test-name-pattern=${pattern}`, `${web}lib/${test}.test.ts`], { encoding: "utf8", env: { ...process.env, TSX_TSCONFIG_PATH: `${web}tsconfig.json` } });
  writeFileSync(path, good);
  const red = r.status !== 0 && why.test(r.stdout);
  if (!red) { wrong++; console.log(r.stdout.slice(-3000), r.stderr.slice(-1000)); }
  console.log(`${red ? "red as it should be" : "NOT RED"}  ${name}`);
}
console.log(`${CASES.length} expected, ${CASES.length - wrong} red`);
process.exitCode = wrong ? 1 : 0;
