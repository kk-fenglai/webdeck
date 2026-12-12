import { and, eq, gt, or, isNull, lt } from "drizzle-orm";
import { decks, users } from "@/lib/db/schema";

export const LOCK_TTL_MS = 5 * 60_000;

export type LockState = "free" | "mine" | { heldBy: string };

export function lockState(row: { lockedBy: string | null; lockedUntil: Date | null }, me: string, now: Date): LockState {
  if (!row.lockedBy || !row.lockedUntil || row.lockedUntil <= now) return "free";
  return row.lockedBy === me ? "mine" : { heldBy: row.lockedBy };
}

// db is imported lazily so the pure lockState stays testable without DATABASE_URL.
const getDb = async () => (await import("@/lib/db")).db;

/** Takes or renews the lock in one conditional UPDATE. False when someone else holds it. */
export async function acquireLock(deckId: string, userId: string, now: Date = new Date()): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .update(decks)
    .set({ lockedBy: userId, lockedUntil: new Date(now.getTime() + LOCK_TTL_MS) })
    .where(and(eq(decks.id, deckId), or(isNull(decks.lockedBy), isNull(decks.lockedUntil), lt(decks.lockedUntil, now), eq(decks.lockedBy, userId))))
    .returning();
  return rows.length > 0;
}

export async function releaseLock(deckId: string, userId: string): Promise<void> {
  const db = await getDb();
  await db
    .update(decks)
    .set({ lockedBy: null, lockedUntil: null })
    .where(and(eq(decks.id, deckId), eq(decks.lockedBy, userId)));
}

/** The display name of whoever holds the lock now; null when it is free or the holder has no name. Never an id or an email. */
export async function lockHolderName(deckId: string, now: Date = new Date()): Promise<string | null> {
  const db = await getDb();
  const [row] = await db
    .select({ name: users.name })
    .from(decks)
    .innerJoin(users, eq(users.id, decks.lockedBy))
    .where(and(eq(decks.id, deckId), gt(decks.lockedUntil, now)))
    .limit(1);
  return row?.name?.trim() || null;
}
