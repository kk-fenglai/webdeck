// An app's requests that arrive at the same moment, on a real Postgres: what only a lock keeps right.
import "../test-session";
import { atOnce, migrated, skip } from "../db/real-postgres";
import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { db } from "../db";
import { connections, connectionSecrets, knowledgeFiles, members, orgs, rateLimits, users } from "../db/schema";
import { filesOf, saveInBatch } from "./files";
import { allows, asks, calls, CLAUDE, codeIn, connected, documents, internet, renew, SITE, trade, type Got } from "./test-app";

process.env.NEXT_PUBLIC_APP_URL = SITE;
const LIN = { user: "lin", space: "lin.a" }, HELD = "select id from connections for update";
const statuses = (all: PromiseSettledResult<Got>[]) => all.map((r) => (r.status === "fulfilled" ? r.value.status : String(r.reason))).sort();

describe("at the same moment", { skip }, () => {
  let net: Awaited<ReturnType<typeof internet>>;
  before(async () => { await migrated(); net = await internet(documents); });
  after(() => net.stop());
  beforeEach(async () => {
    for (const table of [users, orgs, rateLimits]) await db.delete(table);
    await db.insert(users).values({ id: "lin", email: "lin@example.com" });
    await db.insert(orgs).values({ id: "a", name: "Kaiyue", slug: "a" });
    await db.insert(members).values({ id: "lin-a", orgId: "a", userId: "lin", role: "rep" });
  });

  test("a code that comes four times gives tokens once, and then the connection ends", async () => {
    const code = codeIn(await allows(LIN, asks(CLAUDE)));
    const all = await atOnce(HELD, [], Array.from({ length: 4 }, () => () => trade(code)));
    assert.deepEqual(statuses(all), [200, 400, 400, 400]);
    assert.deepEqual(await db.select().from(connections), [], "nobody can say who of them is the app");
  });

  test("a refresh token that comes twice, as when an app asks again, gives tokens that work both times", async () => {
    const { refresh } = await connected(LIN);
    const all = await atOnce(HELD, [], [() => renew(refresh), () => renew(refresh)]);
    assert.deepEqual(statuses(all), [200, 200]);
    for (const r of all) assert.equal((await calls((r as PromiseFulfilledResult<Got>).value.body.access_token)).status, 200);
  });

  test("an app that renews while its connection is being ended is refused, and nothing is left", async () => {
    const { refresh } = await connected(LIN);
    const all = await atOnce("delete from connections", [], [() => renew(refresh), () => renew(refresh)]);
    assert.deepEqual(statuses(all), [400, 400]);
    assert.deepEqual([await db.select().from(connections), await db.select().from(connectionSecrets)], [[], []]);
  });

  test("tries that come together are each counted", async () => {
    const { refresh } = await connected(LIN), counted = async () => (await db.select().from(rateLimits)).reduce((sum, { count }) => sum + count, 0), was = await counted();
    await atOnce("select key from rate_limits for update", [], Array.from({ length: 4 }, () => () => renew(refresh)));
    assert.equal(await counted(), was + 4);
  });

  test("of four files that come to the last two places of a batch, two are kept and none replaces another", async () => {
    const file = (name: string) => ({ orgId: "a", name, kind: "text" as const, uploadedBy: "lin" });
    for (let i = 0; i < 8; i++) assert.ok(await saveInBatch("batch", file(`early ${i}`)));
    const all = await atOnce("lock table knowledge_files in share mode", [], Array.from({ length: 4 }, (_, i) => () => saveInBatch("batch", file(`late ${i}`))));
    const kept = all.map((r) => (r.status === "fulfilled" ? r.value?.name : String(r.reason)));
    assert.equal(kept.filter(Boolean).length, 2, String(kept));
    const names = (await db.select({ name: knowledgeFiles.name }).from(knowledgeFiles)).map((f) => f.name).sort();
    assert.deepEqual(names, [...Array.from({ length: 8 }, (_, i) => `early ${i}`), ...kept.filter((n) => n !== undefined)].sort());
    assert.equal((await filesOf({ user: { id: "lin" }, org: { id: "a" } } as Parameters<typeof filesOf>[0], "batch")).length, 10);
  });
});
