import { and, desc, eq, gt, ne, or, isNull, lte } from "drizzle-orm";
import { deckMessages, decks, users } from "@/lib/db/schema";
import { msg, type Message } from "@/lib/i18n/errors";
import { abortLocalTurns } from "./turn-stop";

export const LOCK_TTL_MS = 5 * 60_000;

/** Thrown inside a save transaction when the turn's lock was stopped or replaced before commit. */
export class TurnAborted extends Error {
  constructor() { super("turn aborted"); }
}

export type LockState = "free" | "mine" | { heldBy: string };

export type StoppedMessage = { content: string; attachments: string[]; slideIndex: number | null };

export type StopLockResult =
  | { status: "stopped"; versionId: string | null; changedAt: string; message: StoppedMessage | null }
  | { status: "already_free"; versionId: string | null; changedAt: string }
  | { status: "forbidden" }
  | { status: "missing" };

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

let lastUntilMs = 0;

/**
 * Takes the lock in one conditional UPDATE and returns its unique `lockedUntil` token (or null if held).
 * With `renew: false` it succeeds only when the lock is free or expired, so one user cannot run two turns at once;
 * with `renew: true` its holder also extends it.
 */
export async function takeLock(deckId: string, userId: string, o: { renew: boolean; now?: Date }): Promise<Date | null> {
  const db = await getDb();
  const now = o.now ?? new Date();
  const untilMs = o.now ? now.getTime() + LOCK_TTL_MS : (lastUntilMs = Math.max(now.getTime() + LOCK_TTL_MS, lastUntilMs + 1));
  const free = notHeld(now);
  const rows = await db
    .update(decks)
    .set({ lockedBy: userId, lockedUntil: new Date(untilMs) })
    .where(and(eq(decks.id, deckId), o.renew ? or(free, eq(decks.lockedBy, userId)) : free))
    .returning();
  return rows[0]?.lockedUntil ?? null;
}

export async function acquireLock(deckId: string, userId: string, o: { renew: boolean; now?: Date }): Promise<boolean> {
  return (await takeLock(deckId, userId, o)) !== null;
}

export async function lockHeld(deckId: string, userId: string, token: Date): Promise<boolean> {
  const db = await getDb();
  const [row] = await db
    .select({ lockedBy: decks.lockedBy, lockedUntil: decks.lockedUntil })
    .from(decks)
    .where(eq(decks.id, deckId))
    .limit(1);
  return row?.lockedBy === userId && row.lockedUntil?.getTime() === token.getTime();
}

export async function releaseLock(deckId: string, userId: string, token?: Date): Promise<void> {
  const db = await getDb();
  await db
    .update(decks)
    .set({ lockedBy: null, lockedUntil: null })
    .where(and(eq(decks.id, deckId), eq(decks.lockedBy, userId), ...(token ? [eq(decks.lockedUntil, token)] : [])));
}

/**
 * Stops a turn started by `userId`: clears the lock atomically (serialized against any in-flight save transaction's
 * `FOR UPDATE` on the same deck row), aborts any local turn controller, and removes the turn's unanswered user message
 * so the studio can restore it into the composer without leaving a failed-turn banner. Refuses when another user holds
 * the lock.
 */
export async function stopLock(deckId: string, userId: string, o: { now?: Date; startedAfter?: Date } = {}): Promise<StopLockResult> {
  const db = await getDb();
  const now = o.now ?? new Date();
  const [stopped] = await db
    .update(decks)
    .set({ lockedBy: null, lockedUntil: null })
    .where(and(eq(decks.id, deckId), eq(decks.lockedBy, userId), gt(decks.lockedUntil, now)))
    .returning();

  if (stopped) {
    abortLocalTurns(deckId, userId);
    const cutoff = o.startedAfter ?? new Date(now.getTime() - LOCK_TTL_MS - 5_000);
    const [last] = await db
      .select({ id: deckMessages.id, role: deckMessages.role, userId: deckMessages.userId, content: deckMessages.content, attachments: deckMessages.attachments, slideIndex: deckMessages.slideIndex, createdAt: deckMessages.createdAt })
      .from(deckMessages)
      .where(eq(deckMessages.deckId, deckId))
      .orderBy(desc(deckMessages.createdAt))
      .limit(1);
    let message: StoppedMessage | null = null;
    if (last && last.role === "user" && last.userId === userId && last.createdAt >= cutoff) {
      await db.delete(deckMessages).where(and(eq(deckMessages.id, last.id), eq(deckMessages.deckId, deckId)));
      message = { content: last.content, attachments: last.attachments, slideIndex: last.slideIndex };
    }
    return { status: "stopped", versionId: stopped.currentVersionId, changedAt: stopped.updatedAt.toISOString(), message };
  }

  const [fresh] = await db
    .select({ lockedBy: decks.lockedBy, lockedUntil: decks.lockedUntil, currentVersionId: decks.currentVersionId, updatedAt: decks.updatedAt })
    .from(decks)
    .where(eq(decks.id, deckId))
    .limit(1);
  if (!fresh) return { status: "missing" };
  const state = lockState(fresh, userId, now);
  if (typeof state === "object" && "heldBy" in state) return { status: "forbidden" };
  return { status: "already_free", versionId: fresh.currentVersionId, changedAt: fresh.updatedAt.toISOString() };
}

/**
 * The display name of whoever holds the lock now, other than `except`; null when it is free, held by `except`, or the
 * holder has no name. Never an id or an email.
 */
export async function lockHolderName(deckId: string, except?: string, now: Date = new Date()): Promise<string | null> {
  const db = await getDb();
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
