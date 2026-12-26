// What one person may make, over the site's own actions and the connector together, on a real database.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { countUse, GENERATIONS_PER_HOUR, NEW_PAGES_PER_DAY } from "./account-limits";
import { db, withTransaction } from "./db";
import { accountUsage, decks, members, orgs, users } from "./db/schema";

const at = (path: string) => new URL(`../${path}`, import.meta.url);
const HTML = "<!DOCTYPE html><html><head><title>x</title></head><body>x</body></html>";
const TOMORROW = "You can't create any more pages today. Please try again tomorrow.";
let connector: typeof import("./connector/protocol");
let pages: typeof import("../app/(admin)/pages/actions");
let slides: typeof import("../app/(admin)/slides/actions");
type Caller = Parameters<typeof import("./connector/protocol").answer>[1];
const people = new Map<string, Caller>();

before(async () => {
  await migrated();
  [connector, pages, slides] = await Promise.all([import("./connector/protocol"), import("../app/(admin)/pages/actions"), import("../app/(admin)/slides/actions")]);
  await db.insert(users).values(["lin", "wei"].map((id) => ({ id, email: `${id}@example.com` })));
  for (const id of ["a", "b"]) {
    const [org] = await db.insert(orgs).values({ id, name: id, slug: id }).returning();
    for (const userId of ["lin", "wei"]) {
      const [member] = await db.insert(members).values({ orgId: id, userId, role: "admin" }).returning();
      people.set(`${userId}@${id}`, { user: { id: userId, email: `${userId}@example.com`, name: null }, org, member, tokenId: "" });
    }
  }
});
beforeEach(async () => { await db.delete(accountUsage); await db.delete(decks); });

/** Calls a tool as `who`, "lin@a" being lin in space a, with one of their keys. The refusal, or null. */
async function tool(who: string, key: string, name: string, args: object) {
  const reply = await connector.answer({ id: 1, method: "tools/call", params: { name, arguments: args } }, { ...people.get(who)!, tokenId: key }, () => {}) as { result: { isError?: boolean; content: { text: string }[] } };
  return reply.result.isError ? reply.result.content[0].text : null;
}
const saves = (who: string, key = "k1") => tool(who, key, "create_page", { kind: "page", title: "x", html: HTML });
const generates = (who: string, key = "k1") => tool(who, key, "generate_page", { user_agreed: true, instruction: "make a page" });
const site = async (who: string, space: string, make: "startPage" | "startReport") => {
  const { value } = await actAs(who, () => (make === "startPage" ? pages.startPage(space, { title: "x" }) : slides.startReport(space, { title: "x" })));
  return "error" in value! ? value.error.code : null;
};
const used = (kind: "page" | "generation", count: number, windowMs = kind === "page" ? 86_400_000 : 3_600_000) =>
  db.insert(accountUsage).values({ userId: "lin", kind, count, windowStart: new Date(Math.floor(Date.now() / windowMs) * windowMs) });

test("one person's new pages are counted together: the site, every key and every space", async () => {
  assert.equal(await saves("lin@a", "k1"), null);
  assert.equal(await saves("lin@b", "k2"), null);
  assert.equal(await tool("lin@a", "k3", "create_page", { title: "x", slides: ["## a"] }), null);
  assert.equal(await generates("lin@a"), null);
  assert.equal(await site("lin", "a", "startPage"), null);
  assert.equal(await site("lin", "b", "startReport"), null);
  assert.equal((await db.select().from(accountUsage).where(eq(accountUsage.kind, "page")))[0].count, 6);
  await db.update(accountUsage).set({ count: NEW_PAGES_PER_DAY }).where(eq(accountUsage.kind, "page"));
  const before = (await db.select().from(decks)).length;
  assert.equal(await saves("lin@a", "a new key"), TOMORROW);
  assert.equal(await generates("lin@b", "a new key"), TOMORROW);
  assert.equal(await site("lin", "a", "startPage"), "limit.pages");
  assert.equal(await site("lin", "b", "startReport"), "limit.pages");
  assert.equal((await db.select().from(decks)).length, before, "nothing was made");
  assert.equal(await saves("wei@a"), null, "a colleague has their own count");
});

test("the twentieth page of a day is made and the next is not, also when they are asked for at once", async () => {
  await used("page", NEW_PAGES_PER_DAY - 1);
  const said = await Promise.all([1, 2, 3].map((n) => saves("lin@a", `k${n}`)));
  assert.deepEqual(said.filter((s) => s === null).length, 1);
  assert.equal((await db.select().from(decks)).length, 1);
});

test("generations are counted over all keys, by the hour, and a refused one uses up no page", async () => {
  await used("generation", GENERATIONS_PER_HOUR - 1);
  assert.equal(await generates("lin@a", "k1"), null);
  const refused = await generates("lin@b", "k2");
  assert.equal(refused, "Allpage can't write another page for you right now. Please try again later.");
  assert.equal((await db.select().from(accountUsage).where(eq(accountUsage.kind, "page")))[0].count, 1);
  assert.equal(await saves("lin@a"), null, "their own AI may still write");
});

test("a page that could not be made is not counted, and a deleted one still is", async () => {
  assert.match((await tool("lin@a", "k", "create_page", { title: "x", slides: ["## a {{v:none}}"] }))!, /no value "none"/);
  assert.equal((await db.select().from(accountUsage)).length, 0);
  assert.equal(await saves("lin@a"), null);
  const [{ id }] = await db.select().from(decks);
  assert.equal(await tool("lin@a", "k", "delete_page", { id }), null);
  assert.equal((await db.select().from(accountUsage))[0].count, 1);
});

test("the next day and the next hour start from nothing", async () => {
  const evening = Date.UTC(2026, 11, 26, 23, 30);
  const use = (kind: "page" | "generation", now: number) => withTransaction((tx) => countUse(tx, "lin", kind, now)).then(() => true, () => false);
  for (const [kind, most, next] of [["page", NEW_PAGES_PER_DAY, Date.UTC(2026, 11, 27)], ["generation", GENERATIONS_PER_HOUR, Date.UTC(2026, 11, 27)]] as const) {
    for (let i = 0; i < most; i++) assert.equal(await use(kind, evening), true, `${kind} ${i + 1}`);
    assert.equal(await use(kind, evening), false);
    assert.equal(await use(kind, next - 1), false);
    assert.equal(await use(kind, next), true);
  }
});

test("no other code makes a project past the count", () => {
  const makes = ["app", "lib", "components"].flatMap((dir) => readdirSync(at(dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /(?<!\.test)\.tsx?$/.test(f) && !f.startsWith("lib/test-") && /insert\((?:schema\.)?decks\)/.test(readFileSync(at(f), "utf8")));
  assert.deepEqual(makes, ["lib/account-limits.ts"], "make a project with addDeck from @/lib/account-limits");
});

