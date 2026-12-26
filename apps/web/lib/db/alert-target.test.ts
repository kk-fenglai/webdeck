// The migration that leaves only the service's name in the records of alerts sent to robots, and in all of them only known reasons.
import { migrated } from "./test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { KNOWN, UNKNOWN } from "../alert-reasons";
import { db } from "./index";
import { notifications } from "./schema";

const DRIZZLE = new URL("../../drizzle/", import.meta.url);
before(async () => { await migrated(); });

const CASES: [channel: string, target: string | null, after: string | null][] = [
  ["wecom", "x".repeat(80), "企业微信"],
  ["wecom", "wecom qyapi.weixin.qq.com", "企业微信"],
  ["wecom", "wecom", "企业微信"],
  ["wecom", "企业微信", "企业微信"],
  ["dingtalk", "x".repeat(80), "钉钉"],
  ["dingtalk", "dingtalk oapi.dingtalk.com", "钉钉"],
  ["dingtalk", "", "钉钉"],
  ["dingtalk", null, null],
  ["other", "x", "群机器人"],
  ["email", "lin@example.com", "lin@example.com"],
  ["-", null, null],
];

const [file, ...more] = readdirSync(DRIZZLE).filter((f) => f.endsWith("_alert_target.sql"));
const statements = readFileSync(new URL(file, DRIZZLE), "utf8");
const run = async () => { for (const s of statements.split("--> statement-breakpoint")) await db.execute(sql.raw(s)); };
const all = () => db.select().from(notifications).orderBy(notifications.id);

test("each robot's record keeps only the service's name, everything else stays, and running it again changes nothing", async () => {
  assert.deepEqual(more, []);
  await db.insert(notifications).values(CASES.map(([channel, target], i) => ({
    id: String(i).padStart(2, "0"), orgId: "org", publicationId: "pub", visitorId: "visitor", visitId: `visit-${i}`, kind: "first_open", channel, target,
    status: i % 2 ? "failed" as const : "sent" as const, error: i % 2 ? "HTTP 404" : null, createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, i)),
  })));
  const old = await all();
  await run();
  const clean = await all();
  assert.deepEqual(clean, old.map((row, i) => ({ ...row, target: CASES[i][2] })));
  await run();
  assert.deepEqual(await all(), clean);
});

const KEPT = [
  "too-many", "merged", "not finished", "robot.address", "not configured", "timed out", "no answer", "no connection", "no connection (ECONNREFUSED)",
  "errcode 93000", "errcode -1", "errcode ?", "HTTP 404", "HTTP 403 validation_error",
];
const OTHERS = ["an old text", "", "HTTP 404 an old text", "HTTP 4040", "errcode an-old-text", "errcode 1\nan old text", "no connection (an old text)", "merged ", "Timed out", "errcode ١"];

test("only known reasons are kept, with everything else of the record, and running it again changes nothing", async () => {
  await db.delete(notifications);
  const errors = [...KEPT, ...OTHERS, null];
  await db.insert(notifications).values(errors.flatMap((error, i) => (["failed", "skipped", "sent"] as const).map((status, j) => ({
    id: `${String(i).padStart(2, "0")}-${j}`, orgId: "org", publicationId: "pub", visitorId: "visitor", visitId: `visit-${i}`, kind: "click", channel: ["email", "-", "wecom"][j], target: j ? null : "lin@example.com",
    status, error, createdAt: new Date(Date.UTC(2026, 10, 2, 0, i, j)),
  }))));
  const old = await all();
  await run();
  const clean = await all();
  assert.deepEqual(clean, old.map((row) => ({ ...row, error: OTHERS.includes(row.error!) ? UNKNOWN : row.error })));
  await run();
  assert.deepEqual(await all(), clean);
});

// A deployed migration is not edited: once this one is, whoever adds a reason to KNOWN deletes this test.
test("the migration knows the same reasons as the page", () => {
  assert.ok(statements.includes(`'${KNOWN.source}'`));
});
