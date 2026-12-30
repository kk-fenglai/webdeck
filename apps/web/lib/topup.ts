// Adding money with Stripe. The customer pays on Stripe's own page; the balance changes only when Stripe's signed notice
// comes, never because somebody came back from that page. What the owner may want to change is at the top.
import Stripe from "stripe";
import { and, eq } from "drizzle-orm";
import { countUse } from "@/lib/account-limits";
import { billing } from "@/lib/charging";
import { db, withTransaction } from "@/lib/db";
import { balances, ledger } from "@/lib/db/schema";
import { filled } from "@/lib/env";
import { logFailure } from "@/lib/errors";
import type { Lang } from "@/lib/i18n/core";
import { MICROS_PER_DOLLAR, setTakenBack, topUp } from "@/lib/ledger";
import { appUrl } from "@/lib/urls";

/** What can be added at once, in whole US dollars. What is paid is what is added. */
export const TOPUPS = [10, 20, 50];
/** Days in which what is left of a top-up is given back. The owner's query in docs/deploy-vercel.md has the same number. */
export const REFUND_DAYS = 14;

const MICROS_PER_CENT = MICROS_PER_DOLLAR / 100;
/** How long Stripe has for one answer; the balance of the account is locked during some of them. */
const ANSWER_WITHIN_MS = 10_000;
/** Stripe takes from 30 minutes to 24 hours. */
const PAGE_OPEN_MS = 60 * 60_000;

/** Stripe, or null without a key for this place: the live site takes only live money, and every other one only Stripe's test mode. */
function stripe(): Stripe | null {
  const key = filled(process.env.STRIPE_SECRET_KEY);
  const mode = process.env.VERCEL_ENV === "production" ? "live" : "test";
  if (!key || !new RegExp(`^[sr]k_${mode}_`).test(key)) return null;
  return new Stripe(key, { timeout: ANSWER_WITHIN_MS, maxNetworkRetries: 0, telemetry: false, httpClient: Stripe.createFetchHttpClient() });
}
const noticeSecret = () => filled(process.env.STRIPE_WEBHOOK_SECRET);

/** Whether money can be added. Only this waits for TOPUP_ENABLED: notices about what was already paid are always taken. */
export const topups = () => process.env.TOPUP_ENABLED === "1" && !!stripe() && !!noticeSecret();
/** Whether there is a balance to look at: the page, its form and the way to it. */
export const showsBalance = () => billing() || topups();

/** Kept by Stripe with the payment, where only this server can write: whom the money is for, and how much was asked. */
const USER = "allpage_user", CENTS = "allpage_cents";

/** The address of Stripe's page to pay one of TOPUPS, or null when it cannot be opened. */
export async function paymentPage(user: { id: string; email: string }, dollars: number, lang: Lang): Promise<string | null> {
  const api = topups() ? stripe() : null;
  if (!api || !TOPUPS.includes(dollars)) return null;
  try {
    await withTransaction((tx) => countUse(tx, user.id, "topup"));
    const back = appUrl("/settings/balance"), cents = dollars * 100;
    const { url } = await api.checkout.sessions.create({
      mode: "payment",
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: cents, product_data: { name: lang === "zh" ? "Allpage 余额" : "Allpage balance" } } }],
      // cards are paid at once; other ways to pay can take days
      allowed_payment_method_types: ["card"],
      // the balance is in dollars, and so is the price
      adaptive_pricing: { enabled: false },
      payment_intent_data: { metadata: { [USER]: user.id, [CENTS]: String(cents) } },
      customer_email: user.email,
      locale: lang,
      expires_at: Math.floor((Date.now() + PAGE_OPEN_MS) / 1000),
      success_url: `${back}?paid={CHECKOUT_SESSION_ID}`,
      cancel_url: back,
    });
    return url;
  } catch (e) {
    logFailure("Stripe payment page", e);
    return null;
  }
}

/** The notice, "unsigned" when Stripe did not sign exactly this body in the last five minutes, or null when none are taken here. */
export function readNotice(body: string, signature: string | null): Stripe.Event | "unsigned" | null {
  const api = stripe(), secret = noticeSecret();
  if (!api || !secret) return null;
  try {
    return api.webhooks.constructEvent(body, signature ?? "", secret);
  } catch {
    return "unsigned";
  }
}

/** What a notice is about. `takenBack` when it can change what a payment is still worth. */
export type TakenBack = "refund" | "dispute";
type About = { payment: string; takenBack: TakenBack | null };
const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id);

/** Null for a notice that changes no balance. */
export function aboutPayment(event: Stripe.Event): About | null {
  const about = (payment: string | undefined, takenBack: TakenBack | null) => (payment ? { payment, takenBack } : null);
  switch (event.type) {
    case "checkout.session.completed":
      return about(idOf(event.data.object.payment_intent), null);
    case "refund.created": case "refund.updated": case "refund.failed":
      return about(idOf(event.data.object.payment_intent), "refund");
    case "charge.dispute.funds_withdrawn": case "charge.dispute.funds_reinstated": case "charge.dispute.closed":
      return about(idOf(event.data.object.payment_intent), "dispute");
    default:
      return null;
  }
}

/** Money that was added; `paymentId` as the ledger has it. */
export type Paid = { userId: string; paymentId: string; micros: number };

/**
 * Brings the ledger in line with what Stripe says of a payment now. Notices come late, twice and in any order, so none is
 * believed for more than which payment to look at. Null when the payment is not for a balance. When it throws, the notice
 * has to come again: whatever was saved by then is not added twice.
 */
export async function settle({ payment, takenBack }: About): Promise<Paid | null> {
  const api = stripe();
  if (!api) throw new Error("Stripe is not set up");
  const p = await api.paymentIntents.retrieve(payment);
  const userId = p.metadata[USER];
  if (!userId) return null;
  if (p.status !== "succeeded" || p.currency !== "usd" || p.amount_received !== p.amount || String(p.amount) !== p.metadata[CENTS]) throw new Error("not the payment that was asked for");
  const paid: Paid = { userId, paymentId: `stripe:${p.id}`, micros: p.amount_received * MICROS_PER_CENT };
  const entry = { ...paid, reason: "stripe" };
  if (!takenBack) await topUp(entry);
  else await withTransaction(async (tx) => {
    await topUp(entry, tx); // its notice may still be on the way; it also locks the balance, so what Stripe says next holds
    await setTakenBack(tx, { ...paid, micros: Math.min(paid.micros, await goneFrom(api, p.id) * MICROS_PER_CENT), reason: takenBack });
  });
  return paid;
}

/** The states of a dispute in which the bank has the money. Before that it only asks (warning_…), and a dispute that was won gave it back. */
const BANK_HAS_IT = new Set<Stripe.Dispute.Status>(["needs_response", "under_review", "lost", "appeal_needs_response", "appeal_under_review"]);

/** The cents of those in one of Stripe's lists that count, over every page: autoPagingToArray() would stop at its limit and not say so. */
async function centsOf<T extends { amount: number; currency: string }>(list: AsyncIterable<T>, counts: (one: T) => boolean): Promise<number> {
  let cents = 0;
  // in another currency the number says nothing: then it is all of the payment
  for await (const one of list) if (counts(one)) cents += one.currency === "usd" ? one.amount : Infinity;
  return cents;
}

/** How many cents of a payment went back to the customer, by refunds that stand and disputes. It can be more than was paid. */
async function goneFrom(api: Stripe, payment: string): Promise<number> {
  const [refunds, disputes] = await Promise.all([
    centsOf(api.refunds.list({ payment_intent: payment, limit: 100 }), (r) => r.status !== "failed" && r.status !== "canceled"),
    centsOf(api.disputes.list({ payment_intent: payment, limit: 100 }), (d) => BANK_HAS_IT.has(d.status)),
  ]);
  return refunds + disputes;
}

/**
 * What to tell someone who comes back from Stripe's page `sessionId`: the micros that were added, or "waiting" when they
 * paid and the notice is not here yet. Null when it is not a payment of theirs.
 */
export async function cameBack(userId: string, sessionId: string): Promise<number | "waiting" | null> {
  const api = stripe();
  if (!api || !/^cs_\w{1,200}$/.test(sessionId)) return null;
  try {
    const { payment_intent: p } = await api.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
    if (!p || typeof p === "string" || p.metadata[USER] !== userId || p.status !== "succeeded") return null;
    const [added] = await db.select({ micros: ledger.micros }).from(ledger).innerJoin(balances, eq(balances.id, ledger.balanceId))
      .where(and(eq(ledger.key, `topup:stripe:${p.id}`), eq(balances.userId, userId)));
    return added?.micros ?? "waiting";
  } catch (e) {
    logFailure("Stripe return page", e);
    return null;
  }
}
