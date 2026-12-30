// Stripe for tests: what it holds, its answers over HTTP, and its notices, signed with its own library. Nothing leaves this process.
import { mock } from "node:test";
import Stripe from "stripe";
import { NextRequest } from "next/server";

export const SECRET = "whsec_made_up";
type Fields = Record<string, unknown>;
type Payment = Fields & { id: string; amount: number };
export const held = {
  payments: new Map<string, Payment>(), refunds: [] as (Fields & { id: string; payment_intent: string })[], disputes: [] as (Fields & { id: string; payment_intent: string })[],
  sessions: new Map<string, Fields>(),
  /** the forms that asked for a payment page */
  asked: [] as URLSearchParams[], mails: [] as { to: string; subject: string; text: string }[],
  /** runs before each answer; may throw or answer itself */
  before: (() => {}) as (path: string) => void | Response | Promise<void | Response>,
};
let n = 0;

export function setUp() {
  Object.assign(process.env, { TOPUP_ENABLED: "1", STRIPE_SECRET_KEY: "sk_test_made_up", STRIPE_WEBHOOK_SECRET: SECRET, RESEND_API_KEY: "fake" });
  delete process.env.RESEND_BASE_URL; delete process.env.VERCEL_ENV;
  held.payments.clear(); held.sessions.clear();
  held.refunds = []; held.disputes = []; held.asked = []; held.mails = []; held.before = () => {};
  const real = globalThis.fetch;
  mock.method(globalThis, "fetch", async (to: unknown, init?: RequestInit) => {
    const url = new URL(String(to instanceof Request ? to.url : to));
    if (url.host.includes("resend")) { held.mails.push(JSON.parse(String(init!.body))); return Response.json({ id: "1" }); }
    if (url.host !== "api.stripe.com") return real(to as string, init);
    const givenUp = new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    return await Promise.race([held.before(url.pathname), givenUp]) ?? answer(url, init);
  });
}
export function takeDown() {
  mock.restoreAll();
  for (const name of ["TOPUP_ENABLED", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "RESEND_API_KEY", "VERCEL_ENV"]) delete process.env[name];
}

const missing = () => Response.json({ error: { type: "invalid_request_error", code: "resource_missing", message: "MARK no such thing" } }, { status: 404 });
function answer(url: URL, init?: RequestInit): Response {
  const [, , kind, ...rest] = url.pathname.split("/"), id = rest.at(-1)!;
  /** One page, as Stripe gives them: as many as asked for, from after the one named. */
  const list = (all: { id: string; payment_intent: string }[]) => {
    const ask = url.searchParams, of = all.filter((x) => x.payment_intent === ask.get("payment_intent"));
    const from = of.findIndex((x) => x.id === ask.get("starting_after")) + 1, to = from + Number(ask.get("limit") ?? 10);
    return Response.json({ object: "list", url: url.pathname, has_more: to < of.length, data: of.slice(from, to) });
  };
  if (kind === "payment_intents") return held.payments.has(id) ? Response.json(held.payments.get(id)) : missing();
  if (kind === "refunds") return list(held.refunds);
  if (kind === "disputes") return list(held.disputes);
  if (kind === "checkout" && init?.method === "POST") {
    const asked = new URLSearchParams(String(init.body));
    held.asked.push(asked);
    return Response.json({ id: "cs_test_1", object: "checkout.session", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
  }
  const session = held.sessions.get(id);
  return session ? Response.json({ ...session, payment_intent: held.payments.get(session.payment_intent as string) ?? null }) : missing();
}

/** Someone paid: a payment as Stripe holds it, and the session it was made in. */
export function paid(userId: string, dollars: number, but: Fields = {}): string {
  const id = `pi_${++n}`, amount = dollars * 100;
  held.payments.set(id, { id, object: "payment_intent", status: "succeeded", currency: "usd", amount, amount_received: amount, metadata: { allpage_user: userId, allpage_cents: String(amount) }, ...but });
  held.sessions.set(`cs_test_${id}`, { id: `cs_test_${id}`, object: "checkout.session", payment_intent: id, payment_status: "paid" });
  return id;
}
export function refunded(payment: string, dollars: number, status = "succeeded") {
  const r = { id: `re_${++n}`, object: "refund", payment_intent: payment, amount: dollars * 100, currency: "usd", status };
  held.refunds.push(r);
  return r;
}
export function disputed(payment: string, dollars: number, status = "needs_response", currency = "usd") {
  const d = { id: `dp_${++n}`, object: "dispute", payment_intent: payment, amount: dollars * 100, currency, status };
  held.disputes.push(d);
  return d;
}

/** The body of a notice as Stripe writes it. Each has a number of its own, also when two are about the same thing. */
export const body = (type: string, object: Fields) => JSON.stringify({ id: `evt_${++n}`, object: "event", type, livemode: false, api_version: "2026-12-16.endive", created: 1, data: { object } });
export const signed = (payload: string, o: { secret?: string; timestamp?: number } = {}) => Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, ...o });
export const notice = (payload: string, signature: string | null = signed(payload)) =>
  new NextRequest("http://localhost:3000/api/stripe/webhook", { method: "POST", body: payload, headers: signature === null ? {} : { "stripe-signature": signature } });
export const completed = (payment: string) => body("checkout.session.completed", { ...held.sessions.get(`cs_test_${payment}`), object: "checkout.session" });
