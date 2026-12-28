import { and, eq, gt, ne, or, isNull, lte } from "drizzle-orm";
import type { DbExecutor } from "@/lib/publish";
import { decks, users } from "@/lib/db/schema";
import { msg, type Message } from "@/lib/i18n/errors";

export const LOCK_TTL_MS = 5 * 60_000;

export type LockState = "free" | "mine" | { heldBy: string };

/**
 * What GET /api/pages/[id]/lock answers and the studios show: who edits, for how long already (`elapsedMs`, absent when
 * free), and the page's current version. A duration, not a time: the reader's clock may be off. `changedAt` is when
 * the page was last changed by anyone, for a studio to tell that it shows an older one.
 */
export type LockView = { state: "free" | "mine" | "held"; name?: string; elapsedMs?: number; versionId: string | null; changedAt?: string };

export function lockState(row: { lockedBy: string | null; lockedUntil: Date | null }, me: string, now: Date): LockState {
  if (!row.lockedBy || !row.lockedUntil || row.lockedUntil <= now) return "free";
  return row.lockedBy === me ? "mine" : { heldBy: row.lockedBy };
}

/**
 * How long the lock has been held. It is taken once, as the turn starts, for LOCK_TTL_MS; the one renewal is a free
 * page's, right before its version is saved, so only that last moment counts from zero again.
 */
export const heldForMs = (lockedUntil: Date, now: Date) => Math.max(0, now.getTime() - (lockedUntil.getTime() - LOCK_TTL_MS));

/** No AI turn holds the page at `now`. */
export const notHeld = (now: Date) => or(isNull(decks.lockedBy), isNull(decks.lockedUntil), lte(decks.lockedUntil, now));

// db is imported lazily so the pure lockState stays testable without DATABASE_URL.
const getDb = async () => (await import("@/lib/db")).db;

/**
 * Takes the lock in one conditional UPDATE. With `renew: false` it succeeds only when the lock is free or expired, so
 * one user cannot run two turns at once (two tabs, a double submit); with `renew: true` its holder also extends it.
 */
export async function acquireLock(deckId: string, userId: string, o: { renew: boolean; now?: Date }): Promise<boolean> {
  const db = await getDb();
  const now = o.now ?? new Date();
  const free = notHeld(now);
  const rows = await db
    .update(decks)
    .set({ lockedBy: userId, lockedUntil: new Date(now.getTime() + LOCK_TTL_MS) })
    .where(and(eq(decks.id, deckId), o.renew ? or(free, eq(decks.lockedBy, userId)) : free))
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

/**
 * The display name of whoever holds the lock now, other than `except`; null when it is free, held by `except`, or the
 * holder has no name. Never an id or an email.
 */
export async function lockHolderName(deckId: string, except?: string, now: Date = new Date(), exec?: DbExecutor): Promise<string | null> {
  const db = exec ?? await getDb();
  const [row] = await db
    .select({ name: users.name })
    .from(decks)
    .innerJoin(users, eq(users.id, decks.lockedBy))
    .where(and(eq(decks.id, deckId), gt(decks.lockedUntil, now), ...(except ? [ne(decks.lockedBy, except)] : [])))
    .limit(1);
  return row?.name?.trim() || null;
}

/** Who edits the page now, as `me` sees it, with the page's current version. */
export async function lockView(deck: { id: string; lockedBy: string | null; lockedUntil: Date | null; currentVersionId: string | null }, me: string): Promise<LockView> {
  const now = new Date();
  const state = lockState(deck, me, now);
  if (state === "free" || !deck.lockedUntil) return { state: "free", versionId: deck.currentVersionId };
  const held = { elapsedMs: heldForMs(deck.lockedUntil, now), versionId: deck.currentVersionId };
  if (state === "mine") return { state, ...held };
  const name = await lockHolderName(deck.id);
  return { state: "held", ...(name ? { name } : {}), ...held };
}

/** What a turn that cannot take the lock tells its author. */
export const busyMessage = (holder: string | null): Message => (holder ? msg("page.busyBy", { name: holder }) : msg("page.busy"));
