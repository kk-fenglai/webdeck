// What Allpage's own AI writing costs a customer, and when it may start. Each number the owner may want to change is here.
// Customers see what was taken in dollars, never tokens, our cost or the markup.
import { and, count, eq, gt } from "drizzle-orm";
import type { Usage } from "@/lib/ai/client";
import { db, type Tx } from "@/lib/db";
import { balances, deckMessages, decks, ledger, users } from "@/lib/db/schema";
import { logFailure, withCode } from "@/lib/errors";
import { msg, type Message } from "@/lib/i18n/errors";
import { balanceOf, chargeUpTo } from "@/lib/ledger";
import type { Money, Receipt, Work } from "@/lib/receipt";

/** What a customer pays for each dollar of cost, by their plan (users.plan). */
export const MARKUP = { free: 2.5, paid: 2 };
export type Plan = keyof typeof MARKUP;
/**
 * What a customer is told that one draft and two AI changes cost in all, a short one and a long one, in micros at a
 * markup of 2.5. Each change is charged; what one costs alone has not been measured. Another markup changes what is
 * shown by itself; another model or fee needs new numbers here.
 * Measured with free pages, one short and one long, without drawn pictures. Slides have not been measured.
 */
const ONE = { at: 2.5, from: 500_000, to: 1_000_000 };
/** Below this, in micros, a balance is nearly used up: the page says so, and a mail goes out (lib/account-alerts.ts). */
export const LOW_BALANCE = 1_000_000;
/** OpenRouter's fee on buying credit, which is part of our cost. */
const CREDIT_FEE = 1.055;
/** How much of what drawn pictures cost is charged: 1 all of it, with the same markup as the text, 0 nothing. */
const PICTURES_CHARGED = 1;
/** What has to be there, in micros, for each piece of writing under way: about the price of a small change. */
const NEEDED_TO_START = 100_000;

/** Off until BILLING_ENABLED=1: nobody is charged or turned away before there is a way to add money. */
export const billing = () => process.env.BILLING_ENABLED === "1";

/** What the calls of one turn cost us, in micros. */
export type Cost = { text: number; pictures: number };
export const noCost = (): Cost => ({ text: 0, pictures: 0 });

/**
 * Adds a call. `usage` is null when the answer came without any, and undefined when there was no answer. One that was
 * answered without its cost goes unpaid, and what it wrote is kept, so the log says it.
 */
export function addCost(cost: Cost, what: keyof Cost, usage: Usage | null | undefined, deck: string): void {
  if (usage !== undefined && usage?.cost_micros === undefined && billing()) logFailure("AI call without a cost", withCode(new Error("not charged"), usage ? "no cost" : "no usage"), { deck });
  cost[what] += usage?.cost_micros ?? 0;
}

/** In whole micros, rounded once. */
export const priceOf = (cost: Cost, plan: Plan) => Math.round((cost.text + cost.pictures * PICTURES_CHARGED) * CREDIT_FEE * MARKUP[plan]);

/**
 * What someone is shown about their money where they ask for writing; null when nothing is charged. `short` says why their
 * balance does not let Allpage's AI start. What a turn will cost is not known before, so each one under way counts as a
 * small one. `held`: the page to be written is already locked for them.
 */
export async function moneyOf(userId: string, held: boolean): Promise<Money | null> {
  if (!billing()) return null;
  const [left, [{ plan }], [writing]] = await Promise.all([
    balanceOf(userId),
    db.select({ plan: users.plan }).from(users).where(eq(users.id, userId)),
    db.select({ n: count() }).from(decks).where(and(eq(decks.lockedBy, userId), gt(decks.lockedUntil, new Date()))),
  ]);
  const forThem = (micros: number) => Math.round((micros * MARKUP[plan]) / ONE.at);
  return {
    left, from: forThem(ONE.from), to: forThem(ONE.to), low: left < LOW_BALANCE,
    short: left < NEEDED_TO_START * Math.max(1, writing.n + (held ? 0 : 1)) ? msg("balance.low") : null,
  };
}

/** Why someone's balance does not let Allpage's AI start, or null. */
export const whyNotStart = async (userId: string, held: boolean): Promise<Message | null> => (await moneyOf(userId, held))?.short ?? null;

/**
 * Takes the price of a turn in the transaction that saves what it wrote, so a turn is saved and paid or neither. `turnId` is
 * the message that asked for it: writing it again after an interruption is not paid twice. Null when nothing was taken.
 */
export async function chargeTurn(tx: Tx, o: { userId: string; turnId: string; kind: "page" | "slides"; cost: Cost; work: Work }): Promise<Receipt | null> {
  if (!billing()) return null;
  const [{ plan }] = await tx.select({ plan: users.plan }).from(users).where(eq(users.id, o.userId));
  const paid = await chargeUpTo(tx, { userId: o.userId, micros: priceOf(o.cost, plan), turnId: o.turnId, reason: o.kind });
  if (!paid.micros) return null;
  await tx.update(deckMessages).set({ work: o.work }).where(eq(deckMessages.id, o.turnId));
  return { ...o.work, micros: -paid.micros, left: paid.balanceAfter };
}

const NO_WORK: Work = { files: 0, read: 0, wrote: 0 };
/** What each message in a project cost the person who reads it, by the message's id. What others paid, and have left, is theirs to know. */
export async function receiptsIn(deckId: string, userId: string): Promise<Map<string, Receipt>> {
  const rows = await db.select({ id: deckMessages.id, work: deckMessages.work, micros: ledger.micros, left: ledger.balanceAfter }).from(deckMessages)
    .innerJoin(ledger, and(eq(ledger.ref, deckMessages.id), eq(ledger.kind, "charge")))
    .innerJoin(balances, and(eq(balances.id, ledger.balanceId), eq(balances.userId, userId)))
    .where(eq(deckMessages.deckId, deckId));
  return new Map(rows.map((r) => [r.id, { ...(r.work ?? NO_WORK), micros: -r.micros, left: r.left }]));
}

/** The receipt of each reply, by the reply's id: a reply follows the message it answers. */
export function receiptsOfReplies(messages: { id: string; role: "user" | "assistant" }[], paid: Map<string, Receipt>): Map<string, Receipt> {
  const out = new Map<string, Receipt>();
  messages.forEach((m, i) => {
    const receipt = m.role === "assistant" && i > 0 ? paid.get(messages[i - 1].id) : undefined;
    if (receipt) out.set(m.id, receipt);
  });
  return out;
}
