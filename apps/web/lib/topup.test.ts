// Adding money with Stripe: what is paid is in the balance once, whoever was signed in when it was ordered gets it, and
// what goes back to the customer leaves it again. The site's own route, action and page on a real database; Stripe is ./test-stripe.
import { actAs, form, shown } from "./test-session";
import { migrated } from "./db/test-db";
import { body, completed, disputed, held, notice, paid, refunded, setUp, signed, takeDown } from "./test-stripe";
import test, { afterEach, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isValidElement, type ReactNode } from "react";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { accountAlerts, accountUsage, balances, ledger, members, orgs, users } from "./db/schema";
import { translate } from "./i18n/core";
import { balanceOf, charge, refund } from "./ledger";

const DOLLAR = 1_000_000;
type Search = Record<string, string>;
let route: typeof import("../app/api/stripe/webhook/route"), actions: typeof import("../app/(admin)/settings/balance/actions");
let Balance: (o: { searchParams: Promise<Search> }) => Promise<ReactNode>, Settings: typeof Balance;
let whyNotStart: typeof import("./charging").whyNotStart, alertAccount: typeof import("./account-alerts").alertAccount;
let logged: string[] = [], turns = 0;

before(async () => {
  await migrated();
  [route, actions, Balance, Settings, { whyNotStart }, { alertAccount }] = await Promise.all([import("../app/api/stripe/webhook/route"), import("../app/(admin)/settings/balance/actions"),
    import("../app/(admin)/settings/balance/page").then((m) => m.default as typeof Balance), import("../app/(admin)/settings/page").then((m) => m.default as unknown as typeof Balance), import("./charging"), import("./account-alerts")]);
  await db.insert(users).values(["a", "b"].map((id) => ({ id, email: `${id}@example.com`, name: "MARK" })));
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values(["a", "b"].map((userId) => ({ orgId: "org", userId, role: "rep" as const })));
});
beforeEach(async () => {
  setUp();
  process.env.BILLING_ENABLED = "1";
  logged = [];
  mock.method(console, "error", (...line: unknown[]) => { logged.push(line.join(" ")); });
  await db.execute(sql`truncate ledger, balances`);
  await db.delete(accountAlerts); await db.delete(accountUsage);
});
afterEach(() => { takeDown(); delete process.env.BILLING_ENABLED; });

/** What the site answers to a notice, with what it does after answering. */
const send = async (payload: string, signature?: string | null) => (await actAs("a", () => route.POST(notice(payload, signature)), { session: "" })).value!.status;
const entries = (userId = "a") => db.select({ kind: ledger.kind, micros: ledger.micros, key: ledger.key, reason: ledger.reason }).from(ledger)
  .innerJoin(balances, eq(balances.id, ledger.balanceId)).where(eq(balances.userId, userId)).orderBy(asc(ledger.id));
const dollarsOf = async (userId = "a") => (await balanceOf(userId)) / DOLLAR;
const spend = (dollars: number, turnId = `t${++turns}`) => charge({ userId: "a", micros: dollars * DOLLAR, turnId, reason: "page" });
const gift = (dollars: number) => db.execute(sql.raw(`select * from adjust_balance('a@example.com', ${dollars}, 'gift', 'gift-${++turns}', true)`));
const page = async (search: Search = {}, lang: "zh" | "en" = "en", who = "a") => (await actAs(who, () => Balance({ searchParams: Promise.resolve(search) }), { cookies: { lang } })).value;
const says = async (...a: Parameters<typeof page>) => shown(await page(...a)).join("");
const has = (node: ReactNode, name: string): boolean => Array.isArray(node) ? node.some((n) => has(n, name))
  : isValidElement<{ children?: ReactNode }>(node) && ((typeof node.type === "function" && node.type.name === name) || has(node.props.children, name));
const pay = (dollars: string, who = "a", more: Record<string, string> = {}, lang = "en") => actAs(who, () => actions.addMoney(form({ dollars, ...more })), { cookies: { lang } });

test("a payment is in the balance to the cent, with one entry and one mail", async () => {
  const id = paid("a", 20);
  assert.equal(await send(completed(id)), 200);
  assert.equal(await dollarsOf(), 20);
  assert.deepEqual(await entries(), [{ kind: "topup", micros: 20 * DOLLAR, key: `topup:stripe:${id}`, reason: "stripe" }]);
  assert.deepEqual(held.mails.map((m) => [m.to, m.subject]), [["a@example.com", "$20.00 added to your Allpage balance"]]);
  assert.match(held.mails[0].text, /now \$20\.00/);
  assert.match(await says(), /Top-up/);
});

test("the mail is in the language of the account", async () => {
  await db.update(users).set({ lang: "zh" }).where(eq(users.id, "a"));
  await send(completed(paid("a", 10)));
  assert.equal(held.mails[0].subject, "已到账 $10.00");
  await db.update(users).set({ lang: null }).where(eq(users.id, "a"));
});

test("the same notice twice, and two notices about one payment, add it once and mail once", async () => {
  const id = paid("a", 20), first = completed(id);
  for (const payload of [first, first, completed(id)]) assert.equal(await send(payload), 200);
  assert.equal(await dollarsOf(), 20);
  assert.equal(held.mails.length, 1);
});

test("a refund whose notice comes first is not announced as money added", async () => {
  const id = paid("a", 20);
  assert.equal(await send(body("refund.created", refunded(id, 20))), 200);
  assert.deepEqual([await dollarsOf(), (await entries()).length, held.mails.length], [0, 2, 0]);
});

test("two payments are two entries", async () => {
  await send(completed(paid("a", 10))); await send(completed(paid("a", 10)));
  assert.equal(await dollarsOf(), 20);
});

test("a notice Stripe did not sign like this, now, is refused and changes nothing", async () => {
  const payload = completed(paid("a", 20)), old = Math.floor(Date.now() / 1000) - 301;
  for (const [what, sent, signature] of [
    ["none", payload, null], ["nonsense", payload, "t=1,v1=00"], ["another secret", payload, signed(payload, { secret: "whsec_other" })],
    ["another body", payload.replace("evt_", "evt_x"), signed(payload)], ["a space more", `${payload} `, signed(payload)], ["too old", payload, signed(payload, { timestamp: old })],
  ] as const) assert.equal(await send(sent, signature), 400, what);
  assert.deepEqual(await entries(), []);
});

test("without the keys, or with a key of the other kind, notices are not taken and nothing can be ordered", async () => {
  const payload = completed(paid("a", 20));
  const off = async (what: string) => {
    assert.equal(await send(payload), 503, what);
    assert.match(String((await pay("10")).to), /paid=closed/, what);
    assert.doesNotMatch(await says(), /Add money/, what);
  };
  for (const name of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]) {
    const was = process.env[name]; process.env[name] = " "; await off(name); process.env[name] = was;
  }
  for (const key of ["sk_live_x", "rk_live_x", "pk_test_x", "x"]) { process.env.STRIPE_SECRET_KEY = key; await off(key); }
  process.env.VERCEL_ENV = "production";
  for (const key of ["sk_test_x", "rk_test_x"]) { process.env.STRIPE_SECRET_KEY = key; await off(`${key} on the live site`); }
  assert.equal(held.asked.length, 0);
  process.env.STRIPE_SECRET_KEY = "rk_live_x";
  assert.equal(await send(payload), 200);
  assert.equal(await dollarsOf(), 20);
});

test("a payment that is not what was asked for adds nothing, and Stripe is told to come again", async () => {
  for (const but of [{ currency: "eur" }, { amount_received: 1900 }, { amount: 5000, amount_received: 5000 }, { status: "processing" }, { status: "requires_payment_method", amount_received: 0 }]) {
    const id = paid("a", 20, but);
    assert.equal(await send(completed(id)), 500, JSON.stringify(but));
    assert.match(logged.at(-1)!, new RegExp(`Stripe notice.*"payment":"${id}"`));
  }
  assert.deepEqual(await entries(), []);
});

test("payments that are for something else are left alone", async () => {
  const other = paid("a", 20, { metadata: {} });
  held.sessions.get(`cs_test_${other}`)!.client_reference_id = "a";
  refunded(other, 20);
  for (const payload of [completed(other), body("refund.created", { payment_intent: other }), body("refund.created", { payment_intent: null }), body("customer.created", { id: "cus_1" })]) assert.equal(await send(payload), 200);
  assert.deepEqual([await entries(), logged], [[], []]);
});

test("a payment for an account that is gone is in the log by its number alone", async () => {
  const id = paid("gone", 20);
  assert.equal(await send(completed(id)), 500);
  assert.equal(logged.length, 1);
  assert.match(logged[0], new RegExp(`"payment":"${id}"`));
  assert.doesNotMatch(logged[0], /example\.com|MARK/);
});

test("when Stripe does not answer, or the database does not say whether it saved, the next notice settles it", async () => {
  const id = paid("a", 20);
  held.before = () => { throw new TypeError("MARK fetch failed"); };
  assert.equal(await send(completed(id)), 500);
  held.before = () => {};
  const run = db.execute.bind(db);
  mock.method(db, "execute", async (...a: Parameters<typeof run>) => { await run(...a); throw Object.assign(new Error("MARK lost"), { code: "ECONNRESET" }); }, { times: 1 });
  assert.equal(await send(completed(id)), 500);
  assert.equal(held.mails.length, 0);
  assert.equal(await send(completed(id)), 200);
  assert.deepEqual([await dollarsOf(), (await entries()).length, held.mails.length], [20, 1, 1]);
  assert.doesNotMatch(logged.join(), /MARK/);
});

test("Stripe that never answers is given up", { timeout: 20_000 }, async () => {
  const id = paid("a", 20);
  mock.timers.enable({ apis: ["setTimeout"] });
  const asked = new Promise<void>((asks) => { held.before = () => { asks(); return new Promise(() => {}); }; });
  const answer = send(completed(id));
  await asked;
  mock.timers.tick(10_000);
  assert.equal(await answer, 500);
  mock.timers.reset();
});

test("a refund, whole or in part, leaves the balance once, and comes back when it fails or is called off", async () => {
  for (const ended of ["failed", "canceled"]) {
    const id = paid("a", 20), was = await dollarsOf();
    await send(completed(id));
    const part = refunded(id, 5, "pending");
    for (const type of ["refund.created", "refund.updated", "refund.created"]) assert.equal(await send(body(type, part)), 200);
    assert.equal(await dollarsOf(), was + 15);
    const rest = refunded(id, 15);
    await send(body("refund.created", rest));
    assert.equal(await dollarsOf(), was);
    part.status = ended;
    await send(body(ended === "failed" ? "refund.failed" : "refund.updated", part));
    assert.equal(await dollarsOf(), was + 5);
  }
  assert.deepEqual((await entries()).slice(0, 4).map((e) => [e.kind, e.micros / DOLLAR, e.reason]), [["topup", 20, "stripe"], ["adjustment", -5, "refund"], ["adjustment", -15, "refund"], ["adjustment", 5, "refund"]]);
});

test("a dispute takes the money when the bank does, not when it only asks, and gives it back when it is won", async () => {
  const id = paid("a", 20);
  await send(completed(id));
  const d = disputed(id, 20, "warning_needs_response");
  const now = async (type: string, status: string) => { d.status = status; assert.equal(await send(body(type, d)), 200); return dollarsOf(); };
  for (const asks of ["warning_needs_response", "warning_under_review", "warning_closed", "prevented"]) assert.equal(await now("charge.dispute.closed", asks), 20, asks);
  for (const has of ["needs_response", "under_review", "lost", "appeal_needs_response", "appeal_under_review"]) assert.equal(await now("charge.dispute.funds_withdrawn", has), 0, has);
  assert.equal(await now("charge.dispute.funds_reinstated", "won"), 20);
  assert.equal(await now("charge.dispute.closed", "won"), 20);
  const text = await says({}, "zh");
  assert.match(text, /银行收回充值/); assert.match(text, /已加回充值/);
  assert.equal((await entries()).filter((e) => e.kind !== "topup").length, 2);
});

test("a dispute in another currency is about the whole payment", async () => {
  const id = paid("a", 20);
  await send(completed(id));
  await send(body("charge.dispute.funds_withdrawn", disputed(id, 3, "needs_response", "eur")));
  assert.equal(await dollarsOf(), 0);
});

/** Every order of a list. */
const orders = <T>(all: T[]): T[][] => (all.length < 2 ? [all] : all.flatMap((x, i) => orders(all.toSpliced(i, 1)).map((rest) => [x, ...rest])));

test("$10 paid, $5 refunded, $10 disputed, the refund fails: nothing is left, in whichever order the notices come", async () => {
  for (const later of ["lost", "won"]) for (const order of orders(["paid", "refund", "dispute", "failed"])) {
    await db.execute(sql`truncate ledger, balances`);
    const id = paid("a", 10), r = refunded(id, 5), d = disputed(id, 10);
    r.status = "failed"; // what Stripe says by the time these come
    const bodies: Record<string, string> = { paid: completed(id), refund: body("refund.created", { ...r, status: "pending" }), dispute: body("charge.dispute.funds_withdrawn", d), failed: body("refund.failed", r) };
    for (const what of order) assert.equal(await send(bodies[what]), 200);
    assert.equal(await dollarsOf(), 0, order.join());
    d.status = later;
    await send(body("charge.dispute.closed", d));
    assert.equal(await dollarsOf(), later === "won" ? 10 : 0, `${later} after ${order.join()}`);
  }
});

test("the same, with each notice sent while Stripe is where the notice says", async () => {
  const id = paid("a", 10), left: number[] = [];
  const then = async (payload: string) => { assert.equal(await send(payload), 200); left.push(await dollarsOf()); };
  await then(completed(id));
  const r = refunded(id, 5); await then(body("refund.created", r));
  const d = disputed(id, 10); await then(body("charge.dispute.funds_withdrawn", d));
  r.status = "failed"; await then(body("refund.failed", r));
  d.status = "won"; await then(body("charge.dispute.funds_reinstated", d));
  assert.deepEqual(left, [10, 5, 0, 0, 10]);
});

test("refunds and disputes past the first page of Stripe's list count too", async () => {
  for (const [add, over, type] of [[refunded, "failed", "refund.created"], [disputed, "won", "charge.dispute.funds_withdrawn"]] as const) {
    const id = paid("a", 20), was = await dollarsOf();
    for (let i = 0; i < 100; i++) add(id, 1, over);
    assert.equal(await send(body(type, add(id, 5, type === "refund.created" ? "succeeded" : "needs_response"))), 200);
    assert.equal(await dollarsOf(), was + 15, type);
  }
});

test("a refund after ten thousand others that failed still counts", async () => {
  const id = paid("a", 20);
  for (let i = 0; i < 10_000; i++) refunded(id, 1, "failed");
  assert.equal(await send(body("refund.created", refunded(id, 1.5))), 200);
  assert.equal(await dollarsOf(), 18.5);
});

test("when a later page of Stripe's list does not come, nothing is recorded until the notice comes again", async () => {
  const id = paid("a", 20);
  for (let i = 0; i < 100; i++) refunded(id, 1, "failed");
  const payload = body("refund.created", refunded(id, 5));
  let pages = 0;
  held.before = (path) => { if (path === "/v1/refunds" && ++pages === 2) return Response.json({ error: { type: "api_error" } }, { status: 500 }); };
  assert.equal(await send(payload), 500);
  assert.deepEqual([pages, await entries()], [2, []]);
  held.before = () => {};
  assert.equal(await send(payload), 200);
  assert.equal(await dollarsOf(), 15);
});

test("a refund whose payment was never told of records both", async () => {
  const id = paid("a", 20);
  await send(body("refund.created", refunded(id, 20)));
  assert.deepEqual((await entries()).map((e) => e.micros / DOLLAR), [20, -20]);
  await send(completed(id));
  assert.equal(await dollarsOf(), 0);
});

test("money that was spent and went back leaves a balance below zero: no writing, said plainly, and new money fills it first", async () => {
  const id = paid("a", 10);
  await send(completed(id)); await spend(3);
  await send(body("refund.created", refunded(id, 10)));
  assert.equal(await dollarsOf(), -3);
  assert.equal((await whyNotStart("a", false))?.code, "balance.low");
  assert.match(await says(), /−\$3\.00[\s\S]*New money covers this first/);
  assert.match(await says({}, "zh"), /−\$3\.00[\s\S]*再充值会先补上这部分/);
  const card = async (lang: string) => shown((await actAs("a", () => Settings({ searchParams: Promise.resolve({}) }), { cookies: { lang } })).value).join("");
  assert.match(await card("en"), /Your balance is −\$3\.00\./); assert.match(await card("zh"), /余额是 −\$3\.00。/);
  held.mails = []; await alertAccount("a");
  assert.deepEqual(held.mails, [], "it is not about to run out");
  await send(completed(paid("a", 20)));
  assert.equal(await dollarsOf(), 17);
  assert.equal(await whyNotStart("a", false), null);
  assert.doesNotMatch(await says(), /covers this first/);
});

test("the order says whom it is for, how much, in dollars, by card, and where to come back to, all from here", async () => {
  process.env.NEXT_PUBLIC_APP_URL = "https://site.example/";
  const { to } = await pay("20", "a", { user: "b", userId: "b", allpage_user: "b", amount: "1", currency: "eur", success_url: "https://elsewhere.example", next: "https://elsewhere.example" });
  delete process.env.NEXT_PUBLIC_APP_URL;
  assert.equal(to?.href, "https://checkout.stripe.com/c/pay/cs_test_1");
  const asked = Object.fromEntries(held.asked[0]), { expires_at, ...rest } = asked;
  assert.deepEqual(rest, {
    mode: "payment", "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd", "line_items[0][price_data][unit_amount]": "2000", "line_items[0][price_data][product_data][name]": "Allpage balance",
    "allowed_payment_method_types[0]": "card", "adaptive_pricing[enabled]": "false", "payment_intent_data[metadata][allpage_user]": "a", "payment_intent_data[metadata][allpage_cents]": "2000",
    customer_email: "a@example.com", locale: "en", success_url: "https://site.example/settings/balance?paid={CHECKOUT_SESSION_ID}", cancel_url: "https://site.example/settings/balance",
  });
  const minutes = (Number(expires_at) * 1000 - Date.now()) / 60_000;
  assert.ok(minutes > 30 && minutes <= 60);
});

test("only the three amounts can be ordered, and only by someone signed in", async () => {
  for (const n of ["", "0", "1", "10.5", "-10", "1000", "NaN", "10,20"]) assert.match(String((await pay(n)).to), /paid=closed/, n);
  const { to } = await actAs("a", () => actions.addMoney(form({ dollars: "10" })), { session: "" });
  assert.match(String(to), /\/login/);
  assert.equal(held.asked.length, 0);
  for (const n of ["10", "20", "50"]) assert.equal((await pay(n, "a", {}, "zh")).to?.host, "checkout.stripe.com");
  assert.deepEqual(held.asked.map((a) => [a.get("line_items[0][price_data][unit_amount]"), a.get("locale")]), [["1000", "zh"], ["2000", "zh"], ["5000", "zh"]]);
});

test("when Stripe refuses the order, or too many were made in an hour, the page says that nothing was charged", async () => {
  held.before = () => Response.json({ error: { type: "invalid_request_error", message: "MARK a@example.com" } }, { status: 400 });
  assert.match(String((await pay("10")).to), /paid=closed/);
  assert.doesNotMatch(logged.join(), /MARK|example\.com/);
  held.before = () => {};
  assert.match(await says({ paid: "closed" }), /You have not been charged/);
  for (let i = 0; i < 25; i++) await pay("10");
  assert.equal(held.asked.length, 19);
  assert.equal((await pay("10", "b")).to?.host, "checkout.stripe.com", "each account has its own count");
});

test("switched off, there is no way to order, and what was already paid or goes back is still recorded", async () => {
  const id = paid("a", 20);
  for (const value of ["", "0", "true"]) {
    process.env.TOPUP_ENABLED = value;
    assert.match(String((await pay("10")).to), /paid=closed/);
    const text = await says();
    assert.doesNotMatch(text, /Add money|\$10|Stripe/); assert.match(text, /To add money, write to/);
  }
  assert.equal(held.asked.length, 0);
  assert.equal(await send(completed(id)), 200);
  assert.equal(await dollarsOf(), 20);
  await send(body("refund.created", refunded(id, 20)));
  assert.equal(await dollarsOf(), 0);
});

test("switched on, the page has the amounts, the rule for refunds and no address to write to for money", async () => {
  for (const [lang, rule] of [["en", /Write to .* within 14 days of a top-up to refund what you haven't used\./], ["zh", /充值后 14 天内写信到 .*，可退还没用过的部分。/]] as const) {
    const text = await says({}, lang);
    for (const amount of ["$10", "$20", "$50"]) assert.ok(text.includes(amount));
    assert.match(text, rule);
    assert.doesNotMatch(text, new RegExp(translate(lang, "要充值，请写信到 {contact}。").split("{")[0]));
  }
});

test("money can be added, and seen, before anything is charged", async () => {
  delete process.env.BILLING_ENABLED;
  await send(completed(paid("a", 20)));
  assert.match(await says(), /\$20\.00[\s\S]*Add money/);
  assert.match(shown((await actAs("a", () => Settings({ searchParams: Promise.resolve({}) }), { cookies: { lang: "en" } })).value).join(""), /\$20\.00 left/);
});

test("coming back shows one's own payment, waits for its notice, and shows nothing of anyone else's", async () => {
  const id = paid("a", 20), back = { paid: `cs_test_${id}` };
  assert.ok(has(await page(back), "FollowPayment"), "paid, and not told of yet");
  assert.equal(await dollarsOf(), 0, "coming back adds nothing");
  await send(completed(id));
  assert.match(await says(back), /\$20\.00 added\./); assert.ok(!has(await page(back), "FollowPayment"));
  for (const [who, search] of [["b", back], ["a", { paid: "cs_test_none" }], ["a", { paid: "../refunds" }], ["a", { paid: "" }], ["a", {}]] as const) {
    const theirs = await page(search as Search, "en", who);
    assert.doesNotMatch(shown(theirs).join(""), / added\./); assert.ok(!has(theirs, "FollowPayment"));
  }
  const asked: string[] = [];
  held.before = (path) => { asked.push(path); };
  for (const no of ["", "../refunds", "cs_test_1/line_items", "pi_1", `cs_${"x".repeat(300)}`]) await page({ paid: no });
  assert.deepEqual(asked, [], "what is not the number of a session is not looked up");
  const open = paid("a", 20, { status: "requires_payment_method" });
  assert.ok(!has(await page({ paid: `cs_test_${open}` }), "FollowPayment"), "not paid");
});

// ---------- what can be refunded: the query the owner runs, taken from the document they take it from ----------
const DOC = readFileSync(new URL("../../../docs/deploy-vercel.md", import.meta.url), "utf8");
const QUERY = DOC.match(/```sql\n(\s+with [^`]*?)```/)![1].replace("customer@example.com", " A@example.com ");
const dayUtc = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
const queryFor = (mailDay: string | null = dayUtc()) => (mailDay === null ? QUERY : QUERY.replace("YYYY-MM-DD", mailDay));
const rows = async (mailDay: string | null = dayUtc()) => (await db.execute<Record<string, string>>(sql.raw(queryFor(mailDay)))).rows.reverse()
  .map((r) => ({ paid: Number(r["美元"]), most: Number(r["最多可退美元"] ?? r["可退美元"]), verdict: r["能不能退"] }));
/** Of each payment, oldest first: what was paid, and the most that can be refunded or why not. Never more in all than the balance. */
const verdicts = async (mailDay: string | null = dayUtc()) => {
  const all = (await rows(mailDay)).map(({ paid, most, verdict }) => [paid, verdict.startsWith("不能退") ? verdict.split("：")[1] : most]);
  const inAll = all.reduce((n, [, can]) => n + (typeof can === "number" ? can : 0), 0);
  assert.ok(inAll <= Math.max(0, await dollarsOf()) + 1e-9, `${inAll} is more than the balance`);
  return all;
};
const top = async (dollars: number) => { const id = paid("a", dollars); await send(completed(id)); return id; };
/** The bank takes a whole payment back; what is returned wins the dispute. */
const dispute = async (id: string, dollars: number) => {
  const d = disputed(id, dollars);
  await send(body("charge.dispute.funds_withdrawn", d));
  return async () => { d.status = "won"; await send(body("charge.dispute.funds_reinstated", d)); };
};
const NOTHING = "已经用完、退过，或被银行收回";

test("what came first is spent first, gifts too, and what is left of a top-up can be refunded", async () => {
  await gift(5); const id = await top(10); await spend(3);
  assert.deepEqual(await verdicts(), [[10, 10]], "the gift went first");
  assert.equal((await db.execute<Record<string, string>>(sql.raw(QUERY))).rows[0]["付款编号"], id);
  await spend(2); assert.deepEqual(await verdicts(), [[10, 10]]);
  await spend(4); assert.deepEqual(await verdicts(), [[10, 6]]);
  await spend(0.001); assert.deepEqual(await verdicts(), [[10, 5.99]], "whole cents, never more than is left");
  await spend(5.995); assert.deepEqual(await verdicts(), [[10, NOTHING]], "less than a cent");
});
test("a later top-up is untouched while an earlier one, or a gift before it, still covers what is spent", async () => {
  await top(10); await spend(3); await gift(5); await top(20);
  assert.deepEqual(await verdicts(), [[10, 7], [20, 20]]);
  await spend(12); assert.deepEqual(await verdicts(), [[10, NOTHING], [20, 20]]);
  await spend(1); assert.deepEqual(await verdicts(), [[10, NOTHING], [20, 19]]);
});
test("money for a turn that was given back was not spent, and a correction downwards was", async () => {
  await top(10); await spend(3, "undone"); await refund({ turnId: "undone", reason: "failed" });
  assert.deepEqual(await verdicts(), [[10, 10]]);
  await gift(-1); assert.deepEqual(await verdicts(), [[10, 9]]);
});
test("a refund comes off its own top-up; one that failed can be made again", async () => {
  await top(10); const id = await top(20), r = refunded(id, 5);
  await send(body("refund.created", r));
  assert.deepEqual(await verdicts(), [[10, 10], [20, 15]]);
  r.status = "failed"; await send(body("refund.failed", r));
  assert.deepEqual(await verdicts(), [[10, 10], [20, 20]]);
});
test("refunding what the query says leaves nothing of that top-up, and all of the others", async () => {
  const id = await top(10); await top(20); await spend(3);
  assert.deepEqual(await verdicts(), [[10, 7], [20, 20]]);
  await send(body("refund.created", refunded(id, 7)));
  assert.deepEqual([await verdicts(), await dollarsOf()], [[[10, NOTHING], [20, 20]], 20]);
});
test("what was spent from a later top-up during a dispute stays spent from it when the dispute is won", async () => {
  const id = await top(10); await top(20);
  const win = await dispute(id, 10); await spend(1);
  assert.deepEqual(await verdicts(), [[10, NOTHING], [20, 19]]);
  await win();
  assert.deepEqual([await verdicts(), await dollarsOf()], [[[10, 10], [20, 19]], 29]);
  await spend(2); assert.deepEqual(await verdicts(), [[10, 8], [20, 19]], "from here on the first is spent first again");
});
test("a turn given back returns its money to the top-up it came from", async () => {
  const id = await top(10); await top(20);
  const win = await dispute(id, 10); await spend(1, "later"); await win(); await spend(2, "first");
  await refund({ turnId: "later", reason: "failed" }); assert.deepEqual(await verdicts(), [[10, 8], [20, 20]]);
  await refund({ turnId: "first", reason: "failed" }); assert.deepEqual(await verdicts(), [[10, 10], [20, 20]]);
});
test("new money covers a balance below zero first, and is whole again when the dispute behind it is won", async () => {
  const id = await top(10); await spend(3);
  const win = await dispute(id, 10);
  assert.deepEqual([await verdicts(), await dollarsOf()], [[[10, NOTHING]], -3]);
  await top(20); assert.deepEqual(await verdicts(), [[10, NOTHING], [20, 17]]);
  await win(); assert.deepEqual(await verdicts(), [[10, 7], [20, 20]]);
});
test("what the ledger says is only the most: each payment has to be looked up at Stripe, and one with a dispute waits", async () => {
  const id = await top(20), other = await top(10);
  const d = disputed(id, 4); await send(body("charge.dispute.funds_withdrawn", d));
  await send(body("refund.created", refunded(other, 1)));
  const [held1, free] = await rows();
  assert.deepEqual([held1.most, free.most], [16, 9]);
  assert.match(held1.verdict, /^先不要退：.*拒付/);
  assert.match(free.verdict, /^先查 Stripe：/);
  d.status = "lost"; await send(body("charge.dispute.closed", d));
  assert.match((await rows())[0].verdict, /^先不要退：/, "the ledger is the same for a dispute that goes on and one that was lost");
  d.status = "won"; await send(body("charge.dispute.funds_reinstated", d));
  const [won] = await rows();
  assert.equal(won.most, 20); assert.match(won.verdict, /^先查 Stripe：/);
});
test("the example in the document is what the query says: money that covered a disputed top-up is free again when it is won", async () => {
  const example = DOC.split("\n").filter((l) => /^ *\| \d\. /.test(l)).map((l) => l.split("|").slice(2, -1).map((c) => Number(c.trim().replace("−", "-"))));
  const seen: number[][] = [];
  const look = async () => { const [first, second] = await rows(); seen.push([await dollarsOf(), first.most, second?.most ?? 0]); };
  const id = await top(10); await spend(6.5); await look();
  const win = await dispute(id, 10); await look();
  await top(20); await look();
  await spend(2); await look();
  await win(); await look();
  assert.deepEqual(seen, [[3.5, 3.5, 0], [-6.5, 0, 0], [13.5, 0, 13.5], [11.5, 0, 11.5], [21.5, 3.5, 18]]);
  assert.deepEqual(example, seen, "the document");
});
test("a correction by hand below zero is spent from the money that comes next", async () => {
  await gift(-5); await top(10); await top(20);
  assert.deepEqual(await verdicts(), [[10, 5], [20, 20]]);
});
/** What the query has to say, worked out dollar by dollar: `by` is what each dollar of a top-up or gift was spent on. */
type Added = { ref: string | null; by: (string | null)[]; back: number };
function spare(all: Added[]) {
  const own = all.map((a) => a.by.filter((x) => !x).length - a.back);
  let missing = own.reduce((n, o) => n + Math.max(0, -o), 0);
  return own.map((o) => { const free = Math.max(0, o), covers = Math.min(free, missing); missing -= covers; return free - covers; });
}
test("made-up histories of payments, gifts, turns, refunds and disputes come out as when each dollar is followed by itself", async () => {
  let seed = 7, wonBack = 0, below = 0;
  const up = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const post = (kind: string, dollars: number, key: string, ref: string | null) => db.execute(sql`select post_to_ledger('a', ${kind}, ${dollars * DOLLAR}::bigint, ${key}, 'x', ${ref}, ${kind === "adjustment"})`);
  for (let history = 0; history < 30; history++) {
    await db.execute(sql`truncate ledger, balances`);
    const all: Added[] = [], turns: string[] = [], log: string[] = [];
    let balance = 0, owed = 0;
    const spendOn = (what: string, dollars: number) => {
      for (; dollars; dollars--) {
        const from = all[spare(all).findIndex(Boolean)];
        if (!from) break;
        from.by[from.by.indexOf(null)] = what;
      }
      return dollars;
    };
    for (let i = 0; i < 16; i++) {
      const what = up(9), n = 1 + up(6), key = `${history}-${i}`, payment = all.filter((a) => a.ref)[up(3)];
      let change = 0;
      if (what < 3) {
        const ref = what < 2 ? `stripe:${key}` : null;
        await post(ref ? "topup" : "adjustment", change = n, key, ref);
        all.push({ ref, by: Array(n).fill(null), back: 0 });
      } else if (what < 5 && balance > 0) {
        await post("charge", change = -Math.min(n, balance), key, key);
        assert.equal(spendOn(key, -change), 0); turns.push(key);
      } else if (what === 5 && turns.length) {
        const turn = turns.splice(up(turns.length), 1)[0];
        for (const a of all) a.by = a.by.map((x) => (x === turn ? (change++, null) : x));
        await post("refund", change, key, turn);
      } else if ((what === 6 || what === 7) && payment) {
        const back = up(payment.by.length + 1);
        change = payment.back - back; payment.back = back;
        if (change) await post("adjustment", change, key, payment.ref);
        if (change > 0) wonBack++;
      } else if (what === 8 && n > 4) {
        await post("adjustment", change = -n, key, null); owed += n;
      }
      balance += change; log.push(`${what}:${change}`);
      if (balance < 0) below++;
      owed = spendOn("by hand", owed);
    }
    const left = spare(all);
    assert.equal(left.reduce((n, x) => n + x, 0), Math.max(0, balance), log.join(" "));
    assert.deepEqual((await verdicts()).map(([, can]) => can), left.filter((_, i) => all[i].ref).map((x) => x || NOTHING), log.join(" "));
  }
  assert.ok(wonBack > 5 && below > 5, `${wonBack} ${below}`);
});
test("after 14 days it is too late, counted by when the customer wrote (UTC), and the page and the query name the same number", async () => {
  const id = await top(20);
  await db.execute(sql`alter table ledger disable trigger ledger_is_final`);
  try {
    // arrived 20 UTC days ago (late in that UTC day); processed today
    await db.execute(sql.raw(`update ledger set created_at = ((now() at time zone 'UTC')::date - interval '20 days' + interval '23 hours')`));
    // wrote on day 14 (6 days ago): still in time even though processed on day 20
    assert.deepEqual(await verdicts(dayUtc(-6)), [[20, 20]]);
    assert.match((await rows(dayUtc(-6)))[0].verdict, /^先查 Stripe：/);
    // wrote on day 15 (5 days ago): too late
    assert.deepEqual(await verdicts(dayUtc(-5)), [[20, "超过 14 天"]]);
    // already partially refunded: only what is left can be refunded
    await send(body("refund.created", refunded(id, 1.5)));
    assert.deepEqual(await verdicts(dayUtc(-6)), [[20, 18.5]]);
    // spent after writing: current ledger still counts
    await spend(3);
    assert.deepEqual(await verdicts(dayUtc(-6)), [[20, 15.5]]);
  } finally {
    await db.execute(sql`alter table ledger enable trigger ledger_is_final`);
  }
  const { REFUND_DAYS } = await import("./topup");
  assert.ok(QUERY.includes(`interval '${REFUND_DAYS} days'`) && QUERY.includes(`超过 ${REFUND_DAYS} 天`));
});

test("missing, invalid, future or earlier-than-arrival mail dates never mislead", async () => {
  await top(10);
  // placeholder left untouched or empty: must not say expired, must ask for the date
  for (const blank of [null, ""]) {
    const [row] = await rows(blank);
    assert.equal(row.most, 0);
    assert.doesNotMatch(row.verdict, /超过 14 天/);
    assert.match(row.verdict, /先填来信日期/);
  }
  // invalid dates do not crash and do not mislead
  for (const bad of ["2026-02-30", "2026-13-01", "not-a-date"]) {
    const [row] = await rows(bad);
    assert.equal(row.most, 0);
    assert.match(row.verdict, /先检查来信日期/);
  }
  // future UTC date
  const [future] = await rows(dayUtc(1));
  assert.equal(future.most, 0);
  assert.match(future.verdict, /先检查来信日期.*将来/);
  // top-up arrived after the customer's mail date
  const [later] = await rows(dayUtc(-1));
  assert.equal(later.most, 0);
  assert.match(later.verdict, /^不能退：.*来信之后才到账/);
});

test("the refund guide covers warning_closed and prior partial refunds", () => {
  assert.match(DOC, /warning_closed/);
  assert.match(DOC, /没用过且之前没退过/);
});
