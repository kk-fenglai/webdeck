// The migration that leaves only the service's name in the records of alerts sent to robots.
import { migrated } from "./test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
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

test("each robot's record keeps only the service's name, everything else stays, and running it again changes nothing", async () => {
  const [file, ...more] = readdirSync(DRIZZLE).filter((f) => f.endsWith("_alert_target.sql"));
  assert.deepEqual(more, []);
  const run = () => db.execute(sql.raw(readFileSync(new URL(file, DRIZZLE), "utf8")));
  const all = () => db.select().from(notifications).orderBy(notifications.id);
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
