// The prepaid money of an account, which is a person whichever key or space they come with. Amounts are whole millionths of
// a US dollar ("micros"), never fractions. The rules live in post_to_ledger() in the database (drizzle/0018_ledger.sql): it
// locks the balance, records an entry once and keeps the balance at zero or more, so the site and a change made by hand
// follow the same ones.
import { eq, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "@/lib/db";
import { balances, ledger } from "@/lib/db/schema";
import { sqlState } from "@/lib/errors";

export const MICROS_PER_DOLLAR = 1_000_000;

/** The balance does not cover the charge; nothing was taken. Inside a transaction the whole transaction is undone. */
export class NotEnoughBalance extends Error {
  constructor() { super("not enough balance"); }
}

/** `repeated`: this was recorded before and nothing changed now; `balanceAfter` is what it left then. */
export type Posted = { micros: number; balanceAfter: number; repeated: boolean };

async function post(on: Db | Tx, e: { userId: string; kind: "topup" | "charge" | "refund"; micros: number; ref: string; reason: string }): Promise<Posted> {
  if (!Number.isSafeInteger(e.micros)) throw new Error("an amount is a whole number of micros");
  try {
    const { rows: [row] } = await on.execute<{ entry_after: string | number; repeated: boolean }>(
      sql`select entry_after, repeated from post_to_ledger(${e.userId}, ${e.kind}, ${e.micros}::bigint, ${`${e.kind}:${e.ref}`}, ${e.reason}, ${e.ref})`);
    return { micros: e.micros, balanceAfter: Number(row.entry_after), repeated: row.repeated };
  } catch (error) {
    throw sqlState(error) === "WD001" ? new NotEnoughBalance() : error;
  }
}

/** Adds a payment. `paymentId` is the provider's name and its number for the payment ("paddle:txn_1"): a notice sent twice adds once. */
export const topUp = (o: { userId: string; micros: number; paymentId: string; reason: string }, on: Db | Tx = db) =>
  post(on, { userId: o.userId, kind: "topup", micros: o.micros, ref: o.paymentId, reason: o.reason });

/** Takes the price of a turn of the AI; `micros` is above zero. `turnId` is the message that asked for it (deck_messages.id, `turn` in the run log's input): charging it again takes nothing. */
export const charge = (o: { userId: string; micros: number; turnId: string; reason: string }, on: Db | Tx = db) =>
  post(on, { userId: o.userId, kind: "charge", micros: -o.micros, ref: o.turnId, reason: o.reason });

/**
 * Charges a turn that is already written: what the balance does not cover is not taken, so it never goes below zero and the
 * work is not lost. `micros` in the answer is what was taken, zero or less.
 */
export async function chargeUpTo(tx: Tx, o: { userId: string; micros: number; turnId: string; reason: string }): Promise<Posted> {
  // locked, so that what is read here still holds when it is taken
  const [held] = await tx.select({ micros: balances.micros }).from(balances).where(eq(balances.userId, o.userId)).for("update");
  const [before] = await tx.select({ micros: ledger.micros, balanceAfter: ledger.balanceAfter }).from(ledger).where(eq(ledger.key, `charge:${o.turnId}`));
  if (before) return { ...before, repeated: true };
  const left = held?.micros ?? 0;
  const micros = Math.min(o.micros, left);
  return micros > 0 ? charge({ ...o, micros }, tx) : { micros: 0, balanceAfter: left, repeated: false };
}

/** Gives back all that was charged for a turn, once. Null when it was never charged. */
export async function refund(o: { turnId: string; reason: string }, on: Db | Tx = db): Promise<Posted | null> {
  const [charged] = await on.select({ userId: balances.userId, micros: ledger.micros }).from(ledger)
    .innerJoin(balances, eq(balances.id, ledger.balanceId)).where(eq(ledger.key, `charge:${o.turnId}`));
  return charged ? post(on, { userId: charged.userId, kind: "refund", micros: -charged.micros, ref: o.turnId, reason: o.reason }) : null;
}

/** What someone has left, in micros; zero for who never had any. */
export async function balanceOf(userId: string, on: Db | Tx = db): Promise<number> {
  const [row] = await on.select({ micros: balances.micros }).from(balances).where(eq(balances.userId, userId));
  return row?.micros ?? 0;
}
