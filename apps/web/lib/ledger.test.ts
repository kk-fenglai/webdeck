// Money: every change is one row, the same thing is recorded once, and nobody is charged into debt. On a real database with
// one connection, so what happens at once waits its turn here; the row lock in post_to_ledger() covers several.
import { migrated } from "./db/test-db";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { asc, eq, sql } from "drizzle-orm";
import { db, withTransaction } from "./db";
import { balances, ledger, users } from "./db/schema";
import { sqlState } from "./errors";
import { balanceOf, charge, MICROS_PER_DOLLAR, NotEnoughBalance, refund, topUp } from "./ledger";

const FIVE = 5 * MICROS_PER_DOLLAR;
let n = 0;
let who = "";
before(migrated);
beforeEach(async () => {
  who = `u${++n}`;
  await db.insert(users).values({ id: who, email: `${who}@example.com` });
});

const pay = (micros: number, paymentId = `test:${who}`) => topUp({ userId: who, micros, paymentId, reason: "top-up" });
const take = (micros: number, run: string) => charge({ userId: who, micros, generationId: `${who}-${run}`, reason: "page" });
const entries = (userId = who) => db.select({ kind: ledger.kind, micros: ledger.micros, after: ledger.balanceAfter, ref: ledger.ref, reason: ledger.reason }).from(ledger)
  .innerJoin(balances, eq(balances.id, ledger.balanceId)).where(eq(balances.userId, userId)).orderBy(asc(ledger.id));
/** The balance, after checking that the rows add up to it one by one. */
async function balance() {
  let sum = 0;
  for (const e of await entries()) assert.equal(e.after, sum += e.micros);
  assert.equal(await balanceOf(who), sum);
  return sum;
}
const state = (code: string) => (e: unknown) => sqlState(e) === code;
const byHand = async (dollars: string, name: string, more = "") => (await db.execute<{ changed_by: string; balance_after: string; already_done: boolean }>(
  sql.raw(`select * from adjust_balance('${who}@Example.com ', ${dollars}, 'trial', '${name}'${more})`))).rows[0];

test("a top-up and charges are rows that add up to the balance, down to a millionth of a dollar", async () => {
  assert.equal(await balanceOf(who), 0);
  assert.deepEqual(await pay(FIVE), { micros: FIVE, balanceAfter: FIVE, repeated: false });
  assert.deepEqual(await take(412_345, "a"), { micros: -412_345, balanceAfter: 4_587_655, repeated: false });
  await take(1, "b");
  assert.equal(await balance(), 4_587_654);
  assert.deepEqual((await entries()).map(({ kind, ref, reason }) => [kind, ref, reason]), [["topup", `test:${who}`, "top-up"], ["charge", `${who}-a`, "page"], ["charge", `${who}-b`, "page"]]);
});

test("the same payment, run or refund again changes nothing and answers as the first time", async () => {
  await pay(FIVE);
  const first = await take(100, "a");
  await take(50, "b");
  assert.deepEqual(await take(100, "a"), { ...first, repeated: true });
  assert.equal((await pay(FIVE)).repeated, true);
  assert.equal((await refund({ generationId: `${who}-a`, reason: "failed" }))!.balanceAfter, FIVE - 50);
  assert.equal((await refund({ generationId: `${who}-a`, reason: "failed" }))!.repeated, true);
  assert.equal((await take(100, "a")).repeated, true, "a charge given back is not taken again");
  assert.equal(await balance(), FIVE - 50);
  assert.equal(await refund({ generationId: "never", reason: "failed" }), null);
});

test("a known run with another amount or another person is an error, not a repeat", async () => {
  await pay(FIVE);
  await take(100, "a");
  await assert.rejects(take(101, "a"), state("WD002"));
  await db.insert(users).values({ id: `${who}x`, email: `${who}x@example.com` });
  await assert.rejects(topUp({ userId: `${who}x`, micros: FIVE, paymentId: `test:${who}`, reason: "top-up" }), state("WD002"));
  assert.equal(await balanceOf(`${who}x`), 0);
  assert.equal(await balance(), FIVE - 100);
});

test("a charge the balance does not cover takes nothing, the last cent can be spent", async () => {
  await assert.rejects(take(1, "none"), NotEnoughBalance);
  await pay(1000);
  await assert.rejects(take(1001, "a"), NotEnoughBalance);
  assert.equal(await balance(), 1000);
  assert.equal((await take(1000, "a")).balanceAfter, 0, "the refused run can be charged later");
});

test("charges asked for at once never take more than there is", async () => {
  await pay(1000);
  const said = await Promise.allSettled(Array.from({ length: 15 }, (_, i) => take(100, `${i}`)));
  assert.equal(said.filter((s) => s.status === "fulfilled").length, 10);
  assert.ok(said.every((s) => s.status === "fulfilled" || s.reason instanceof NotEnoughBalance));
  assert.equal(await balance(), 0);
});

test("a charge belongs to the caller's transaction: when that fails nothing was taken", async () => {
  await pay(1000);
  await assert.rejects(withTransaction(async (tx) => {
    await charge({ userId: who, micros: 100, generationId: `${who}-a`, reason: "page" }, tx);
    throw new Error("the page was not saved");
  }), /not saved/);
  assert.equal(await balance(), 1000);
});

test("no amount that is a fraction, zero, too large or of the wrong sign is recorded", async () => {
  await pay(1000);
  for (const micros of [0.5, NaN, Infinity, 2 ** 53]) await assert.rejects(take(micros, "a"), /whole number/);
  for (const micros of [0, -5]) await assert.rejects(take(micros, "a"), state("23514"));
  for (const micros of [0, -5]) await assert.rejects(pay(micros, "other"), state("23514"));
  await assert.rejects(topUp({ userId: who, micros: 5, paymentId: "", reason: "top-up" }), state("23514"));
  await assert.rejects(topUp({ userId: "nobody", micros: 5, paymentId: "p", reason: "top-up" }), state("23503"));
  assert.equal(await balance(), 1000);
});

test("a change by hand is in dollars, done once per name, and goes below zero only when told to", async () => {
  const said = await byHand("5.00", `${who}-1`);
  assert.deepEqual([Number(said.changed_by), Number(said.balance_after), said.already_done], [5, 5, false]);
  assert.equal((await byHand("5.00", `${who}-1`)).already_done, true);
  assert.equal(await balance(), FIVE);
  await assert.rejects(byHand("-5.01", `${who}-2`), state("WD001"));
  await byHand("-5.01", `${who}-2`, ", true");
  assert.equal(await balance(), -10_000);
  await assert.rejects(take(1, "a"), NotEnoughBalance);
  await pay(4000);
  assert.equal(await balance(), -6000, "a top-up smaller than the debt still counts");
  for (const [dollars, name] of [["0.0000001", "x"], ["0", "x"], ["null", "x"], ["1", " "]]) await assert.rejects(byHand(dollars, name));
  await assert.rejects(db.execute(sql`select * from adjust_balance('nobody@example.com', 1, 'trial', 'y')`));
});

test("a recorded row cannot be changed or deleted, nor an account that has a balance", async () => {
  await pay(1000);
  const [{ id }] = await db.select({ id: ledger.id }).from(ledger).orderBy(sql`id desc`).limit(1);
  await assert.rejects(db.update(ledger).set({ micros: 1 }).where(eq(ledger.id, id)));
  await assert.rejects(db.delete(ledger).where(eq(ledger.id, id)));
  await assert.rejects(db.delete(users).where(eq(users.id, who)), state("23503"));
  assert.equal(await balance(), 1000);
});

test("the site changes a balance only through post_to_ledger, and never by hand", () => {
  const at = (path: string) => new URL(`../${path}`, import.meta.url);
  const code = ["app", "lib", "components"].flatMap((dir) => readdirSync(at(dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`)).filter((f) => /(?<!\.test)\.tsx?$/.test(f));
  const having = (words: RegExp) => code.filter((f) => words.test(readFileSync(at(f), "utf8")));
  assert.deepEqual(having(/post_to_ledger\(\$/), ["lib/ledger.ts"]);
  assert.deepEqual(having(/(?:insert|update|delete)\((?:schema\.)?(?:balances|ledger)\)|(?:insert into|update|delete from) "?(?:balances|ledger)\b/i), []);
  assert.deepEqual(having(/adjust_balance/), []);
});
