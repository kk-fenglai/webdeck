// The mails about an account's money: when they go out, and that nothing is told twice. Real database; only Resend's answer is made up.
import { GOOD, call, model, project, turn, who } from "./test-turns";
import { actAs, form } from "./test-session";
import test, { afterEach, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { alertAccount, spentThisMonth } from "./account-alerts";
import { db } from "./db";
import { accountAlerts, decks, users } from "./db/schema";
import { charge, refund, topUp } from "./ledger";

const DOLLAR = 1_000_000;
let n = 0;
let mails: { to: string; subject: string; text: string }[] = [];
let answer: () => Promise<Response>;
const me = () => who().user.id;
const add = (dollars: number) => topUp({ userId: me(), micros: dollars * DOLLAR, paymentId: `test:${++n}`, reason: "test" });
const spend = (dollars: number, turnId = `t${++n}`) => charge({ userId: me(), micros: Math.round(dollars * DOLLAR), turnId, reason: "page" });
const limit = (dollars: number | null) => db.update(users).set({ monthlyAlertMicros: dollars === null ? null : dollars * DOLLAR }).where(eq(users.id, me()));
/** The subjects of the mails that `alertAccount` sends now. */
async function told(now?: Date) { mails = []; await alertAccount(me(), now); return mails.map((m) => m.subject); }

beforeEach(async () => {
  Object.assign(process.env, { BILLING_ENABLED: "1", RESEND_API_KEY: "fake" });
  delete process.env.RESEND_BASE_URL;
  answer = async () => Response.json({ id: "1" });
  await db.execute(sql`truncate ledger, balances`);
  await db.delete(accountAlerts); await db.delete(decks);
  await limit(null);
  const real = globalThis.fetch;
  mock.method(globalThis, "fetch", (url: unknown, init?: RequestInit) => {
    if (!String(url).includes("resend")) return real(url as string, init);
    mails.push(JSON.parse(String(init!.body)));
    return answer();
  });
});
afterEach(() => { mock.restoreAll(); delete process.env.BILLING_ENABLED; delete process.env.RESEND_API_KEY; });

test("a balance below a dollar is told once for each time money was added", async () => {
  assert.deepEqual(await told(), [], "an account that never had money has none to lose");
  await add(5); await spend(4);
  assert.deepEqual(await told(), [], "exactly a dollar is not below it");
  await spend(0.26);
  assert.deepEqual(await told(), ["Your Allpage balance is down to $0.74"]);
  assert.equal(mails[0].to, who().user.email);
  assert.match(mails[0].text, /\/settings\/balance$/);
  await spend(0.5);
  assert.deepEqual(await told(), []);
  await add(5);
  assert.deepEqual(await told(), []);
  await spend(4.5);
  assert.deepEqual(await told(), ["Your Allpage balance is down to $0.74"]);
});

test("money given back is not money added", async () => {
  await add(1); await spend(0.5, "back");
  assert.equal((await told()).length, 1);
  await refund({ turnId: "back", reason: "x" }); await spend(0.6);
  assert.deepEqual(await told(), []);
});

test("a month over the chosen number is told once a month, and again for another number", async () => {
  await add(50); await spend(5);
  assert.deepEqual(await told(), [], "nobody asked");
  await limit(5);
  assert.deepEqual(await told(), [], "exactly the number is not over it");
  await spend(0.2);
  assert.deepEqual(await told(), ["You have spent $5.20 on Allpage this month"]);
  assert.match(mails[0].text, /over the \$5\.00 you set/);
  await spend(1);
  assert.deepEqual(await told(), []);
  await limit(6);
  assert.deepEqual(await told(), ["You have spent $6.20 on Allpage this month"]);
  await limit(5);
  assert.deepEqual(await told(), [], "a number told before, set again in the same month");
});

test("only this month counts, less what was given back", async () => {
  await add(50); await spend(5, "x"); await spend(2);
  await refund({ turnId: "x", reason: "x" });
  assert.equal(await spentThisMonth(me()), 2 * DOLLAR);
  const next = new Date(); next.setUTCMonth(next.getUTCMonth() + 1, 1);
  assert.equal(await spentThisMonth(me(), next), 0);
});

test("turns that end at the same moment send one mail", async () => {
  await add(1); await spend(0.5);
  mails = [];
  await Promise.all(Array.from({ length: 8 }, () => alertAccount(me())));
  assert.equal(mails.length, 1);
});

test("a mail that was refused is tried again after the next turn, one that may have arrived is not", async () => {
  const log = mock.method(console, "error", () => {});
  await add(1); await spend(0.5);
  answer = async () => Response.json({ statusCode: 403, name: "validation_error", message: "x" }, { status: 403 });
  assert.equal((await told()).length, 1);
  answer = async () => new Response("", { status: 502 });
  assert.equal((await told()).length, 1);
  assert.deepEqual(await told(), []);
  assert.equal(log.mock.calls.length, 2);
  assert.doesNotMatch(log.mock.calls.map((c) => c.arguments.join(" ")).join(), /@/);
});

test("in the account's language, and not at all while billing is off", async () => {
  await db.update(users).set({ lang: "zh" }).where(eq(users.id, me()));
  await add(1); await spend(0.5);
  delete process.env.BILLING_ENABLED;
  assert.deepEqual(await told(), []);
  process.env.BILLING_ENABLED = "1";
  assert.deepEqual(await told(), ["你的 Allpage 余额还剩 $0.50"]);
  await db.update(users).set({ lang: null }).where(eq(users.id, me()));
});

test("a paid turn sends it by itself: slides, a page, and a page written through the connector", async () => {
  model.usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost: 0.1 };
  for (const kind of ["slides", "page"] as const) {
    await db.execute(sql`truncate ledger, balances`); await add(1);
    mails = [];
    await turn(kind, await project(kind));
    assert.equal(mails.length, 1, kind);
  }
  await db.execute(sql`truncate ledger, balances`); await add(1);
  mails = [];
  model.answer = GOOD.page;
  const later: (() => Promise<void>)[] = [];
  await call("generate_page", { user_agreed: true, instruction: "make a page", kind: "page" }, (work) => { later.push(work); });
  for (const work of later) await work();
  assert.equal(mails.length, 1);
  model.usage = undefined;
});

test("the number is set and taken away on the balance page, and nonsense changes nothing", async () => {
  const { setMonthlyAlert } = await import("../app/(admin)/settings/balance/actions");
  const set = async (dollars: string) => {
    const { to } = await actAs(me(), () => setMonthlyAlert(form({ dollars })));
    return [to?.searchParams.get("alert"), (await db.select().from(users).where(eq(users.id, me())))[0].monthlyAlertMicros];
  };
  assert.deepEqual(await set("12.34"), ["saved", 12_340_000]);
  for (const bad of ["-1", "0", "abc", "1e9", "NaN"]) assert.deepEqual(await set(bad), ["invalid", 12_340_000], bad);
  assert.deepEqual(await set(""), ["saved", null]);
});
