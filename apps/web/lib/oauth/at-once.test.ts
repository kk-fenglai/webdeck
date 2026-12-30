// Two things at once with an account from Google or Microsoft: first sign-ins, adding it, and taking an unused account away. It takes real locks, so it runs on a real Postgres.
import { atOnce, migrated, skip } from "../db/real-postgres";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import type { Identity } from "./providers";

const who: Identity = { id: "1001", name: "Lin", email: "lin@example.com", proven: true };
before(async () => { if (!skip) await migrated(); });

test("two first sign-ins at once make one account, and both are in", { skip }, async () => {
  const [{ enter }, { db }, { users, accounts }] = await Promise.all([import("./accounts"), import("../db"), import("../db/schema")]);
  // a third one has written the address and not finished, so both come to wait for it
  const ends = await atOnce("lock table users in share row exclusive mode", [], [() => enter("google", who), () => enter("google", who)]);
  assert.deepEqual(ends.map((e) => (e.status === "fulfilled" ? e.value : String(e.reason))), ["in", "in"]);
  assert.deepEqual([(await db.select().from(users)).length, (await db.select().from(accounts)).length], [1, 1]);
});

test("one provider account given to two accounts at once goes to one of them", { skip }, async () => {
  const [{ bind }, { db }, { users, accounts }] = await Promise.all([import("./accounts"), import("../db"), import("../db/schema")]);
  await db.insert(users).values(["a", "b"].map((id) => ({ id, email: `${id}@example.com` })));
  const other = { ...who, id: "2002" };
  const ends = await atOnce("lock table accounts in share row exclusive mode", [], ["a", "b"].map((user) => () => bind({ user, version: 0 }, "google", other)));
  assert.deepEqual(ends.map((e) => (e.status === "fulfilled" ? e.value : String(e.reason))).sort(), ["in", "taken"]);
  assert.equal((await db.select().from(accounts)).filter((a) => a.providerAccountId === "2002").length, 1);
});

// ---------- "I already have an account" while another tab makes a space ----------
async function fresh(id: string) {
  const [{ enter }, { db }, { accounts, users }, { eq }] = await Promise.all([import("./accounts"), import("../db"), import("../db/schema"), import("drizzle-orm")]);
  assert.equal(await enter("google", { ...who, id, email: `${id}@example.com` }), "in");
  const [a] = await db.select().from(accounts).where(eq(accounts.providerAccountId, id));
  return { id: a.userId, there: async () => (await db.select().from(users).where(eq(users.id, a.userId))).length === 1 };
}
const ways = async () => {
  const [{ removeUnused }, { createWorkspace, acceptInvite }] = await Promise.all([import("../unused-account"), import("../workspace")]);
  return { removeUnused, createWorkspace, acceptInvite };
};
/** Two calls that wait for the account's row in this order: Postgres gives the lock to who came first. */
async function inOrder<T>(id: string, first: () => Promise<T>, second: () => Promise<T>) {
  const { Client } = await import("pg"), look = new Client({ connectionString: process.env.DATABASE_URL });
  await look.connect();
  const waiting = async () => (await look.query("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows[0].n as number;
  try {
    return await atOnce("select 1 from users where id = $1 for update", [id], [first, async () => {
      for (const end = Date.now() + 10_000; !(await waiting()); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) throw new Error("the first never came to wait");
      return second();
    }]);
  } finally { await look.end(); }
}
const ended = (all: PromiseSettledResult<unknown>[]) => all.map((e) => (e.status === "fulfilled" ? e.value : String(e.reason)));

test("the space comes first: the account stays, with its space", { skip }, async () => {
  const { id, there } = await fresh("first-space"), { removeUnused, createWorkspace } = await ways();
  assert.deepEqual(ended(await inOrder<unknown>(id, () => createWorkspace(id, "", { kind: "personal", lang: "zh" }), () => removeUnused(id, 0))), [true, null]);
  assert.ok(await there());
});

test("the account goes first: making a space, or joining a team, says so and makes nothing", { skip }, async () => {
  const { removeUnused, createWorkspace, acceptInvite } = await ways(), { db } = await import("../db"), { orgs } = await import("../db/schema");
  const before = (await db.select().from(orgs)).length;
  const a = await fresh("first-gone"), b = await fresh("first-gone-too");
  assert.deepEqual(ended(await inOrder<unknown>(a.id, () => removeUnused(a.id, 0), () => createWorkspace(a.id, "", { kind: "personal", lang: "zh" }))), ["google", false]);
  assert.deepEqual(ended(await inOrder<unknown>(b.id, () => removeUnused(b.id, 0), () => acceptInvite(b.id, "tok", ""))), ["google", null]);
  assert.deepEqual([await a.there(), await b.there(), (await db.select().from(orgs)).length], [false, false, before]);
});

test("anything written for the account waits for the lock, also what knows nothing of it", { skip }, async () => {
  const { id, there } = await fresh("a-token"), { removeUnused } = await ways(), { db } = await import("../db"), { apiTokens, orgs } = await import("../db/schema");
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  const [gone, token] = await inOrder<unknown>(id, () => removeUnused(id, 0), () => db.insert(apiTokens).values({ orgId: "org", userId: id, name: "x", prefix: "wd_x", hash: "h" }));
  assert.deepEqual([(gone as PromiseFulfilledResult<unknown>).value, token.status, await there()], ["google", "rejected", false]);
});
