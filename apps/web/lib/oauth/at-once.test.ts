// The same person signs in for the first time in two tabs at once. It takes real locks, so it runs on a real Postgres.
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
