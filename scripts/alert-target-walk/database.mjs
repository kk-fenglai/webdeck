// The migration on a real PostgreSQL, run by drizzle-kit as a deployment does. All data is made up here.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import pg from "pg";

const SERVER = "postgres://walk:walk@127.0.0.1:5432/";
const web = new URL("../../apps/web/", import.meta.url).pathname;
const journalOf = (dir) => JSON.parse(readFileSync(join(dir, "meta/_journal.json"), "utf8"));
const OURS = journalOf(join(web, "drizzle")).entries.find((e) => e.tag.endsWith("_alert_target"));
const BEFORE = journalOf(join(web, "drizzle")).entries.filter((e) => e.idx < OURS.idx);
let checks = 0;
const ok = (what, run) => { run(); checks++; console.log(`ok  ${what}`); };

/** A folder of migrations with these entries. */
function folder(entries, files = {}) {
  const dir = mkdtempSync(join(web, ".walk-"));
  cpSync(join(web, "drizzle"), dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, "meta/_journal.json"), JSON.stringify({ ...journalOf(dir), entries: entries.map((e, idx) => ({ ...e, idx })) }));
  return dir;
}
function migrate(name, dir) {
  const config = join(dir, "config.json");
  writeFileSync(config, JSON.stringify({ dialect: "postgresql", out: `./${dir.slice(web.length)}`, schema: "./lib/db/schema.ts", dbCredentials: { url: SERVER + name } }));
  const r = spawnSync("npx", ["drizzle-kit", "migrate", `--config=${config.slice(web.length)}`], { cwd: web, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
}
const admin = new pg.Client(SERVER + "walk");
await admin.connect();
async function database(name) {
  await admin.query(`create database ${name}`);
  const c = new pg.Client(SERVER + name);
  await c.connect();
  return c;
}
const rows = async (c, table) => (await c.query(`select to_jsonb(t) as row from ${table} t order by id`)).rows.map((r) => r.row);

const CASES = [
  ["wecom", "x".repeat(80), "企业微信"], ["wecom", "wecom qyapi.weixin.qq.com", "企业微信"], ["wecom", "企业微信", "企业微信"], ["wecom", "", "企业微信"],
  ["dingtalk", "x".repeat(80), "钉钉"], ["dingtalk", "dingtalk oapi.dingtalk.com", "钉钉"], ["dingtalk", null, null],
  ["other", "x", "群机器人"], ["email", "lin@example.com", "lin@example.com"], ["-", null, null],
];
const KEPT = [
  null, "too-many", "merged", "not finished", "robot.address", "not configured", "timed out", "no answer", "no connection", "no connection (ECONNREFUSED)",
  "errcode 93000", "errcode 310000", "errcode -1", "errcode ?", "HTTP 404", "HTTP 502", "HTTP 403 validation_error",
];
const OTHERS = ["an old text", "", "HTTP 404 an old text", "HTTP 4040", "errcode an-old-text", "errcode 1\nan old text", "no connection (an old text)", "merged ", "Timed out", "errcode ١"];
const ERRORS = [...KEPT, ...OTHERS];
const insert = (c, id, channel, target, i) => c.query(
  "insert into notifications (id, org_id, publication_id, visitor_id, visit_id, kind, channel, target, status, error, created_at) values ($1,'org','pub',$2,$3,$4,$5,$6,$7,$8,$9)",
  [id, `visitor-${i}`, `visit-${i}`, ["first_open", "repeat_open", "click"][i % 3], channel, target, ["sent", "failed", "skipped"][i % 3], ERRORS[i % ERRORS.length], `2026-11-01 00:00:${String(i % 60).padStart(2, "0")}.123456`]);
const fill = async (c) => { for (let i = 0; i < 300; i++) await insert(c, String(i).padStart(4, "0"), ...CASES[i % CASES.length].slice(0, 2), i); };

const c = await database("deploy");
migrate("deploy", folder(BEFORE));
await fill(c);
await c.query("insert into orgs (id, name, slug) values ('org', 'Org', 'org')");
await c.query(`insert into notify_channels (id, org_id, type, config) values ('w', 'org', 'wecom', '{"webhook":"https://robot.example.com/not-a-key"}')`);
const old = await rows(c, "notifications"), channels = await rows(c, "notify_channels");
migrate("deploy", folder([...BEFORE, OURS]));
const clean = await rows(c, "notifications");
ok(`${old.length} records before, ${clean.length} after`, () => assert.deepEqual([old.length, clean.length], [300, 300]));
const reason = (i) => (OTHERS.includes(ERRORS[i % ERRORS.length]) ? "unknown" : ERRORS[i % ERRORS.length]);
ok("only two columns differ: the target of robots' records is the service's name, and only known reasons are kept", () => assert.deepEqual(clean, old.map((r, i) => ({ ...r, target: CASES[i % CASES.length][2], error: reason(i) }))));
const seen = (same) => JSON.stringify([...new Set(old.filter((r, i) => (r.error === clean[i].error) === same).map((r) => r.error))]);
console.log(`    kept: ${seen(true)}\n    replaced: ${seen(false)}`);
ok("every known and every other reason was among them", () => assert.deepEqual([seen(true), seen(false)], [JSON.stringify(KEPT), JSON.stringify(OTHERS)]));
const now = await rows(c, "notify_channels");
ok("the robots' settings are as they were", () => assert.deepEqual(now, channels));

await insert(c, "9999", "wecom", "wecom qyapi.weixin.qq.com", 0);
migrate("deploy", folder([...BEFORE, OURS]));
const later = await rows(c, "notifications");
ok("a second deployment does not run it again, and leaves a record written during the build as it is", () => assert.deepEqual([later.slice(0, 300), later[300].target], [clean, "wecom qyapi.weixin.qq.com"]));
await c.query(readFileSync(join(web, "drizzle", `${OURS.tag}.sql`), "utf8"));
const again = await rows(c, "notifications");
ok("the statements run by hand give that record the name and changes nothing else", () => assert.deepEqual(again, [...clean, { ...later[300], target: "企业微信" }]));

// the version that is live while the build of this one runs, on the changed database
const repo = new URL("../../", import.meta.url).pathname, oldTree = mkdtempSync("/tmp/old-");
const sh = (command, args, options) => { const r = spawnSync(command, args, { encoding: "utf8", ...options }); assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`); return r.stdout; };
sh("git", ["worktree", "add", "--force", "--detach", oldTree, "85e50e2"], { cwd: repo });
symlinkSync(join(repo, "node_modules"), join(oldTree, "node_modules"));
cpSync(new URL("./old-code.ts", import.meta.url).pathname, join(oldTree, "apps/web/lib/old-code.ts"));
const said = sh("node", ["--import", "tsx", "apps/web/lib/old-code.ts"], { cwd: oldTree, env: { ...process.env, DATABASE_URL: `${SERVER}deploy`, TSX_TSCONFIG_PATH: "apps/web/tsconfig.json" } });
console.log(`    ${said.trim()}`);
const written = async () => (await c.query("select channel, target, status, error from notifications where org_id = 'old' and channel <> 'email' order by created_at, channel")).rows.map((r) => Object.values(r));
const fromOld = await written();
console.log(`    the earlier version wrote: ${JSON.stringify(fromOld)}`);
const HOST = "wecom qyapi.weixin.qq.com";
ok("the earlier version sends, records and shows alerts on the changed database; what it writes has its own form", () => assert.deepEqual(fromOld, [
  ["wecom", "企业微信", "failed", "unknown"], ["wecom", HOST, "sent", null], ["wecom", HOST, "failed", "errcode 93000"], ["wecom", HOST, "failed", "HTTP 502"], ["wecom", HOST, "failed", "errcode an-old-text"], ["-", null, "skipped", "merged"],
]));
await c.query(readFileSync(join(web, "drizzle", `${OURS.tag}.sql`), "utf8"));
const settled = await written();
ok("the migration's statements run by hand give those the form of this version", () => assert.deepEqual(settled, [
  ["wecom", "企业微信", "failed", "unknown"], ["wecom", "企业微信", "sent", null], ["wecom", "企业微信", "failed", "errcode 93000"], ["wecom", "企业微信", "failed", "HTTP 502"], ["wecom", "企业微信", "failed", "unknown"], ["-", null, "skipped", "merged"],
]));
await c.end();

const other = (when) => ({ ...OURS, when, tag: "0099_other" }), files = { "0099_other.sql": 'create table "other" ("id" text);' };
for (const [name, when, runs] of [["earlier", OURS.when - 1, true], ["later", OURS.when + 1, false]]) {
  const d = await database(name);
  migrate(name, folder([...BEFORE, other(when)], files));
  await fill(d);
  migrate(name, folder([...BEFORE, other(when), OURS], files));
  const names = (await rows(d, "notifications")).filter((r) => r.target === "企业微信").length;
  ok(`with another migration, ${name} than this one, already deployed, this one ${runs ? "runs" : "is left out without an error"}`, () => assert.equal(names, runs ? 120 : 30));
  if (!runs) {
    migrate(name, folder([...BEFORE, other(when), { ...OURS, when: when + 1 }], files));
    const after = (await rows(d, "notifications")).filter((r) => r.target === "企业微信").length;
    ok("generated again with a later time, it runs", () => assert.equal(after, 120));
  }
  await d.end();
}
await admin.end();
console.log(`11 checks expected, ${checks} passed`);
assert.equal(checks, 11);
