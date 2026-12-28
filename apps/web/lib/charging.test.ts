// What a customer pays for Allpage's AI: whole turns through the site's routes and the connector, on a real database, with a
// stand-in model that says what each call cost.
import { ask, call, GOOD, model, project, routes, turn, viewer, who } from "./test-turns";
import test, { afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { and, asc, eq, sql } from "drizzle-orm";
import { billing, chargeTurn, MARKUP, noCost, priceOf, receiptsIn, receiptsOfReplies, whyNotStart } from "./charging";
import type { Receipt } from "./receipt";
import { statement } from "./statement";
import { db, withTransaction } from "./db";
import { balances, deckMessages, deckPermissions, decks, deckVersions, generations, ledger, users } from "./db/schema";
import { balanceOf, topUp } from "./ledger";
import { sentence, readMessage } from "./i18n/errors";

const DOLLAR = 1_000_000;
let payment = 0;
const me = () => who().user.id;
const add = (micros: number, userId = me()) => topUp({ userId, micros, paymentId: `test:${++payment}`, reason: "test" });
const cost = (dollars: number) => { model.usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cost: dollars }; };
const charges = () => db.select({ micros: ledger.micros, ref: ledger.ref, reason: ledger.reason }).from(ledger).where(eq(ledger.kind, "charge")).orderBy(asc(ledger.id));
const refusal = (events: string) => { const said = /event: error\ndata: (.*)/.exec(events); return said ? readMessage((JSON.parse(said[1]) as { message: unknown }).message).code : null; };
/** One turn: why it was refused or null, and what it took. */
async function pays(kind: "slides" | "page", id: string, how = {}) {
  const before = await balanceOf(me());
  const { events } = await turn(kind, id, how);
  return { refused: refusal(events), took: before - (await balanceOf(me())) };
}

beforeEach(async () => {
  process.env.BILLING_ENABLED = "1";
  model.refuse = null; model.usage = undefined;
  model.plain = { mode: "rewrite", edits: [], replyLang: "", reply: "" };
  // what one test left does not count in the next: tables with a history are emptied whole
  await db.execute(sql`truncate ledger, balances`);
  await db.delete(generations); await db.delete(decks);
  await db.update(users).set({ plan: "free" });
});
afterEach(() => { delete process.env.BILLING_ENABLED; mock.restoreAll(); });

test("the price is our cost with the fee on credit, times the plan's markup, rounded once", () => {
  assert.equal(priceOf({ text: 215_668, pictures: 0 }, "free"), Math.round(215_668 * 1.055 * 2.5));
  assert.equal(priceOf({ text: 215_668, pictures: 0 }, "paid"), Math.round(215_668 * 1.055 * 2));
  assert.equal(priceOf({ text: 100_000, pictures: 40_000 }, "free"), priceOf({ text: 140_000, pictures: 0 }, "free"), "a picture costs like text");
  assert.deepEqual(MARKUP, { free: 2.5, paid: 2 });
  assert.equal(priceOf(noCost(), "free"), 0);
});

test("a saved turn of each kind takes exactly the price of all its calls, under the message that asked for it", async () => {
  await add(5 * DOLLAR);
  cost(0.1);
  for (const kind of ["slides", "page"] as const) {
    const id = await project(kind);
    assert.deepEqual(await pays(kind, id), { refused: null, took: 263_750 });
    const [asked] = await db.select().from(deckMessages).where(and(eq(deckMessages.deckId, id), eq(deckMessages.role, "user")));
    assert.deepEqual((await charges()).at(-1), { micros: -263_750, ref: asked.id, reason: kind });
    const runs = await db.select().from(generations).where(eq(generations.deckId, id));
    assert.deepEqual(runs.map((r) => [(r.input as { turn: string }).turn, r.costMicros]), [[asked.id, 100_000]]);
  }
  await db.update(users).set({ plan: "paid" }).where(eq(users.id, me()));
  const page = (await db.select().from(decks).where(eq(decks.kind, "page")))[0].id;
  assert.deepEqual(await pays("page", page), { refused: null, took: 2 * 211_000 }, "a change that became a rewrite is two calls");
});

test("a turn that fails takes nothing, whatever its calls cost", async () => {
  await add(DOLLAR);
  cost(0.1);
  const [slides, page] = [await project("slides"), await project("page")];
  assert.deepEqual(await pays("page", page, { answer: "<p>not a page" }), { refused: "ai.incomplete", took: 0 });
  assert.equal((await pays("slides", slides, { answer: "<slide>" })).took, 0);
  model.refuse = { status: 402 };
  assert.deepEqual(await pays("page", page), { refused: "ai.unavailable", took: 0 });
  assert.deepEqual(await charges(), []);
});

test("without enough balance no model is asked, nothing is written, and the reason says where to add money", async () => {
  await add(99_999);
  model.sent = [];
  for (const kind of ["slides", "page"] as const) {
    const id = await project(kind);
    const { text } = await ask(routes()[kind], id, { message: "x", attachments: [], retryOf: null });
    assert.equal(refusal(text), "balance.low");
    const [run] = await db.select().from(generations).where(eq(generations.deckId, id));
    assert.deepEqual([run.status, run.model, run.error?.code], ["failed", null, "balance.low"]);
  }
  assert.equal(model.sent.length, 0);
  assert.equal((await db.select().from(deckVersions)).length, 0);
  assert.match(sentence("en", { code: "balance.low" }), /Settings → Balance.*for free/);
  await add(1);
  assert.equal(await whyNotStart(me(), true), null, "ten cents are enough to begin");
});

test("a turn dearer than the balance is saved and takes what is left, never more", async () => {
  await add(150_000);
  cost(0.2);
  const id = await project("page");
  assert.deepEqual(await pays("page", id), { refused: null, took: 150_000 });
  assert.equal((await db.select().from(deckVersions).where(eq(deckVersions.deckId, id))).length, 1);
  assert.equal(await balanceOf(me()), 0);
  assert.equal(refusal((await ask(routes().page, id, { message: "x", attachments: [], retryOf: null })).text), "balance.low");
});

test("every page being written needs its own ten cents, so one small balance does not start many", async () => {
  await add(250_000);
  const lock = async () => db.update(decks).set({ lockedBy: me(), lockedUntil: new Date(Date.now() + 60_000) }).where(eq(decks.id, await project("page")));
  await lock();
  assert.equal(await whyNotStart(me(), true), null);
  assert.equal(await whyNotStart(me(), false), null);
  await lock();
  assert.equal(await whyNotStart(me(), true), null);
  assert.equal((await whyNotStart(me(), false))?.code, "balance.low");
});

test("the same turn is charged once, also when it was written again and cost something else", async () => {
  await add(DOLLAR);
  const pay = (text: number) => withTransaction((tx) => chargeTurn(tx, { userId: me(), turnId: "t", kind: "page", cost: { text, pictures: 0 }, work: { files: 0, read: 0, wrote: 0 } }));
  assert.equal((await pay(100_000))!.micros, 263_750);
  assert.equal((await pay(300_000))!.micros, 263_750);
  assert.equal(await balanceOf(me()), DOLLAR - 263_750);
});

test("a page that cannot be saved is not charged: both are one transaction", async () => {
  await add(DOLLAR);
  cost(0.1);
  const id = await project("page");
  await db.execute(sql`create function refuse_it() returns trigger language plpgsql as $$ begin raise exception 'x'; end $$`);
  await db.execute(sql`create constraint trigger refuse_it after insert on deck_versions deferrable initially deferred for each row execute function refuse_it()`);
  mock.method(console, "error", () => {});
  try {
    const r = await pays("page", id);
    assert.ok(r.refused);
    assert.equal(r.took, 0);
  } finally {
    await db.execute(sql`drop trigger refuse_it on deck_versions`);
  }
  assert.deepEqual(await charges(), []);
});

test("the person who asks pays, in a page of someone else too", async () => {
  await add(DOLLAR); await add(DOLLAR, viewer());
  cost(0.1);
  const id = await project("page");
  await db.update(decks).set({ ownerId: viewer() }).where(eq(decks.id, id));
  await db.insert(deckPermissions).values({ deckId: id, principalKind: "user", principalId: me(), level: "edit" });
  assert.equal((await pays("page", id)).took, 263_750);
  assert.equal(await balanceOf(viewer()), DOLLAR);
});

test("through the connector: refused before a page is made when the balance is low, charged once when it is written", async () => {
  const args = { user_agreed: true, instruction: "make a page", kind: "page" };
  await assert.rejects(call("generate_page", args), /balance is too low[\s\S]*\/settings\/balance[\s\S]*create_page, which is free/);
  assert.equal((await db.select().from(decks)).length, 0);
  await add(DOLLAR);
  cost(0.1);
  model.answer = GOOD.page;
  const later: (() => Promise<void>)[] = [];
  await call("generate_page", args, (work) => { later.push(work); });
  for (const work of later) await work();
  assert.equal(await balanceOf(me()), DOLLAR - 263_750);
});

test("the payer is told what was read, written, taken and left: as the turn ends, in the chat, on the balance page and through the connector", async () => {
  await add(5 * DOLLAR); await add(DOLLAR, viewer());
  cost(0.1);
  const id = await project("page");
  await db.update(decks).set({ orgId: who().org.id }).where(eq(decks.id, id));
  const { events } = await turn("page", id);
  const done = JSON.parse(/event: done\ndata: (.*)/.exec(events)![1]) as { receipt: Receipt };
  assert.deepEqual({ ...done.receipt }, { files: done.receipt.files, read: done.receipt.read, wrote: 5, micros: 263_750, left: 4_736_250 });
  const messages = await db.select().from(deckMessages).where(eq(deckMessages.deckId, id)).orderBy(asc(deckMessages.createdAt));
  const shown = async (userId: string) => [...receiptsOfReplies(messages, await receiptsIn(id, userId))];
  assert.deepEqual(await shown(me()), [[messages[1].id, done.receipt]]);
  assert.deepEqual(await shown(viewer()), [], "a colleague does not see what someone else paid or has left");

  const { entries, more } = await statement(me());
  const all = await db.select().from(ledger).orderBy(asc(ledger.id));
  const mine = all.filter((e) => e.balanceId === all[0].balanceId).reverse();
  assert.deepEqual(entries.map((e) => [e.id, e.micros, e.balanceAfter]), mine.map((e) => [e.id, e.micros, e.balanceAfter]));
  assert.equal(more, false);
  assert.equal(entries[0].page?.href, `/pages/${id}`);
  assert.equal(entries[0].work?.wrote, 5);
  assert.deepEqual((await statement(viewer())).entries.map((e) => [e.kind, e.micros]), [["topup", DOLLAR]]);

  const said = JSON.stringify(await call("read_page", { id }));
  assert.match(said, /"paid[^:]*:.{0,4}(Read|Wrote).*This took \$0\.26 from your balance and left \$4\.74\./);
  await db.update(deckMessages).set({ createdAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(deckMessages.deckId, id));
  assert.doesNotMatch(JSON.stringify(await call("read_page", { id })), /This took/, "old news is not told again");

  await db.delete(decks).where(eq(decks.id, id));
  assert.deepEqual((await statement(me())).entries.map((e) => [e.kind, e.page]), [["charge", null], ["topup", null]]);
});

test("the statement comes in parts of fifty, newest first", async () => {
  for (let i = 0; i < 51; i++) await add(1);
  const first = await statement(me());
  assert.deepEqual([first.entries.length, first.more], [50, true]);
  const rest = await statement(me(), first.entries.at(-1)!.id);
  assert.deepEqual([rest.entries.map((e) => e.balanceAfter), rest.more], [[1], false]);
});

test("with billing off nobody is charged or turned away", async () => {
  delete process.env.BILLING_ENABLED;
  cost(0.1);
  assert.deepEqual(await pays("page", await project("page")), { refused: null, took: 0 });
  assert.equal((await db.select().from(balances)).length, 0);
});

test("a call answered without its cost is in the server log once, with the project and the reason; what it wrote is kept and nothing is taken", async () => {
  await add(DOLLAR);
  const log = mock.method(console, "error", () => {});
  const lines = () => { const said = log.mock.calls.map((c) => c.arguments.join(" ")).filter((l) => l.includes("AI call without a cost")); log.mock.resetCalls(); return said; };
  for (const [usage, why] of [[undefined, "no-usage"], [{ prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, "no-cost"]] as const) {
    for (const kind of ["slides", "page"] as const) {
      model.usage = usage;
      const id = await project(kind);
      assert.deepEqual(await pays(kind, id), { refused: null, took: 0 });
      assert.equal((await db.select().from(deckVersions).where(eq(deckVersions.deckId, id))).length, 1);
      const said = lines();
      assert.equal(said.length, 1, `${kind} ${why}: ${said.join("\n")}`);
      const at = JSON.parse(said[0].slice(said[0].indexOf("{")));
      assert.deepEqual([at.deck, at.code], [id, why]);
      assert.doesNotMatch(said[0], /保温杯|报价|给客户/);
    }
  }
  model.usage = undefined;
  const id = await project("page");
  model.refuse = { status: 402 };
  await pays("page", id);
  model.refuse = null;
  await db.execute(sql`truncate ledger, balances`);
  for (const kind of ["slides", "page"] as const) await ask(routes()[kind], await project(kind), { message: "x", attachments: [], retryOf: null });
  assert.deepEqual(lines(), [], "a call that failed or was never made was not answered");
  await add(DOLLAR);
  delete process.env.BILLING_ENABLED;
  await pays("page", await project("page"));
  assert.deepEqual(lines(), [], "with billing off there is nothing to miss");
});

test("only the value 1 switches charging on", () => {
  for (const value of ["true", "0", "", undefined]) {
    if (value === undefined) delete process.env.BILLING_ENABLED; else process.env.BILLING_ENABLED = value;
    assert.equal(billing(), false, String(value));
  }
  process.env.BILLING_ENABLED = "1";
  assert.equal(billing(), true);
});

test("about what one costs follows the markup of the plan, and the balance what was taken", async () => {
  await add(5 * DOLLAR);
  const { moneyOf } = await import("./charging");
  const shown = async () => { const m = await moneyOf(me(), false); return m && [m.left, m.from, m.to]; };
  assert.deepEqual(await shown(), [5 * DOLLAR, 500_000, 1_000_000]);
  cost(0.1);
  await pays("page", await project("page"));
  assert.deepEqual(await shown(), [5 * DOLLAR - 263_750, 500_000, 1_000_000]);
  await db.update(users).set({ plan: "paid" }).where(eq(users.id, me()));
  assert.deepEqual((await shown())!.slice(1), [400_000, 800_000]);
  const was = MARKUP.paid;
  MARKUP.paid = 3;
  try { assert.deepEqual((await shown())!.slice(1), [600_000, 1_200_000]); } finally { MARKUP.paid = was; }
  delete process.env.BILLING_ENABLED;
  assert.equal(await shown(), null);
});
