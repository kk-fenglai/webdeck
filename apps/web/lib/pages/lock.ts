import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, gte, ne, or, isNull, lte } from "drizzle-orm";
import { deckMessages, decks, deckSources, knowledgeFiles, users } from "@/lib/db/schema";
import { msg, type Message } from "@/lib/i18n/errors";
import type { DbExecutor } from "@/lib/publish";
import { abortLocalTurns } from "./turn-stop";

export const LOCK_TTL_MS = 5 * 60_000;

/** Thrown inside a save transaction when the turn's lock was stopped or replaced before commit. */
export class TurnAborted extends Error {
  constructor() { super("turn aborted"); }
}

export type LockState = "free" | "mine" | { heldBy: string };

export type StoppedMessage = {
  content: string;
  attachments: string[];
  files?: { id: string; name: string }[];
  slideIndex: number | null;
};

export type TurnStatus = "saved" | "failed" | "stopped";

export type StopLockResult =
  | { status: "stopped"; versionId: string | null; changedAt: string; message: StoppedMessage | null }
  | { status: "already_free"; versionId: string | null; changedAt: string; turnStatus?: TurnStatus }
  | { status: "forbidden" }
  | { status: "missing" };

/**
 * What GET /api/pages/[id]/lock answers and the studios show: who edits, for how long already (`elapsedMs`, absent when
 * free), and the page's current version. A duration, not a time: the reader's clock may be off. `token` is the ISO
 * `lockedUntil` of the current turn, returned only when `state === "mine"` so the holder can stop that exact turn.
 * `messageId` is the running turn's user message id (when `state === "mine"`), and `turnStatus` answers directly
 * whether a queried `messageId` saved, failed, or was stopped.
 * `changedAt` is when the page was last changed by anyone, for a studio to tell that it shows an older one.
 */
export type LockView = { state: "free" | "mine" | "held"; name?: string; elapsedMs?: number; token?: string; messageId?: string; turnStatus?: TurnStatus; arrived?: boolean; versionId: string | null; changedAt?: string };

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
const getTx = async () => (await import("@/lib/db")).withTransaction;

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
 * Authoritatively checks whether a turn (identified by its stored user `messageId`) saved, failed, or was stopped:
 * - `"stopped"`: the user message was removed from `deck_messages` by `stopLock`.
 * - `"saved"`: the user message exists and an assistant reply was stored after it (covers page save, slides saveTurn, and slides saveReply).
 * - `"failed"`: the user message exists with no assistant reply after it (left in chat for retry).
 */
export async function turnStatusOf(deckId: string, messageId: string, exec?: DbExecutor): Promise<TurnStatus> {
  const runner = exec ?? (await getDb());
  const [userMsg] = await runner
    .select({ id: deckMessages.id, createdAt: deckMessages.createdAt })
    .from(deckMessages)
    .where(and(eq(deckMessages.id, messageId), eq(deckMessages.deckId, deckId)))
    .limit(1);
  if (!userMsg) return "stopped";
  const rows = await runner
    .select({ id: deckMessages.id, role: deckMessages.role })
    .from(deckMessages)
    .where(and(eq(deckMessages.deckId, deckId), gte(deckMessages.createdAt, userMsg.createdAt)))
    .orderBy(asc(deckMessages.createdAt));
  const idx = rows.findIndex((r) => r.id === userMsg.id);
  return idx !== -1 && rows[idx + 1]?.role === "assistant" ? "saved" : "failed";
}

/**
 * Checks whether `userId` already stored a user message matching `contentSha256` on `deckId` after `afterMessageId`
 * (when provided and still present). Used to avoid duplicate sends after a network drop before SSE `turn`.
 */
export async function messageArrivedAfter(
  deckId: string,
  userId: string,
  afterMessageId: string | null,
  contentSha256: string,
): Promise<boolean> {
  const db = await getDb();
  let afterTime: Date | null = null;
  if (afterMessageId) {
    const [anchor] = await db
      .select({ createdAt: deckMessages.createdAt })
      .from(deckMessages)
      .where(and(eq(deckMessages.id, afterMessageId), eq(deckMessages.deckId, deckId)))
      .limit(1);
    afterTime = anchor?.createdAt ?? null;
  }
  const rows = await db
    .select({ id: deckMessages.id, content: deckMessages.content })
    .from(deckMessages)
    .where(and(
      eq(deckMessages.deckId, deckId),
      eq(deckMessages.userId, userId),
      eq(deckMessages.role, "user"),
      ...(afterTime ? [gte(deckMessages.createdAt, afterTime)] : []),
    ))
    .orderBy(desc(deckMessages.createdAt))
    .limit(20);
  const needle = contentSha256.toLowerCase();
  return rows.some((r) => r.id !== afterMessageId && createHash("sha256").update(r.content).digest("hex") === needle);
}

/** The running turn's stored user message id when `userId` holds `token`, or undefined if not yet inserted. */
export async function activeTurnMessageId(deckId: string, userId: string, token: Date): Promise<string | undefined> {
  const db = await getDb();
  const cutoff = new Date(token.getTime() - LOCK_TTL_MS - 5_000);
  const [last] = await db
    .select({ id: deckMessages.id, role: deckMessages.role, userId: deckMessages.userId, createdAt: deckMessages.createdAt })
    .from(deckMessages)
    .where(eq(deckMessages.deckId, deckId))
    .orderBy(desc(deckMessages.createdAt))
    .limit(1);
  if (last && last.role === "user" && last.userId === userId && last.createdAt >= cutoff) return last.id;
  return undefined;
}

/**
 * Stops the specific turn `(userId, token)` in one transaction: locks the deck row (`FOR UPDATE`), verifies
 * `lockedBy === userId && lockedUntil === token` (even if the 5-minute TTL has passed), clears the lock, and removes
 * the turn's unanswered user message atomically. A mismatched token (late stop colliding with a newer turn) leaves the
 * newer turn untouched. Refuses with `forbidden` when another user holds an active lock.
 */
export async function stopLock(deckId: string, userId: string, token: Date, o: { now?: Date; startedAfter?: Date; messageId?: string } = {}): Promise<StopLockResult> {
  const withTransaction = await getTx();
  const now = o.now ?? new Date();
  const result = await withTransaction(async (tx): Promise<StopLockResult> => {
    const [fresh] = await tx
      .select({ lockedBy: decks.lockedBy, lockedUntil: decks.lockedUntil, currentVersionId: decks.currentVersionId, updatedAt: decks.updatedAt })
      .from(decks)
      .where(eq(decks.id, deckId))
      .for("update");
    if (!fresh) return { status: "missing" };

    if (fresh.lockedBy === userId && fresh.lockedUntil?.getTime() === token.getTime()) {
      await tx.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, deckId));
      const cutoff = o.startedAfter ?? new Date(token.getTime() - LOCK_TTL_MS - 5_000);
      const [last] = await tx
        .select({ id: deckMessages.id, role: deckMessages.role, userId: deckMessages.userId, content: deckMessages.content, attachments: deckMessages.attachments, slideIndex: deckMessages.slideIndex, createdAt: deckMessages.createdAt })
        .from(deckMessages)
        .where(eq(deckMessages.deckId, deckId))
        .orderBy(desc(deckMessages.createdAt))
        .limit(1);
      let message: StoppedMessage | null = null;
      if (last && last.role === "user" && last.userId === userId && last.createdAt >= cutoff && (!o.messageId || last.id === o.messageId)) {
        await tx.delete(deckMessages).where(and(eq(deckMessages.id, last.id), eq(deckMessages.deckId, deckId)));
        let files: { id: string; name: string }[] | undefined;
        if (last.attachments.length) {
          const wanted = new Set(last.attachments);
          const linked = await tx
            .select({ id: knowledgeFiles.id, name: knowledgeFiles.name })
            .from(deckSources)
            .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId))
            .where(eq(deckSources.deckId, deckId));
          const resolved = linked.filter((f) => wanted.has(f.id));
          if (resolved.length) files = resolved;
        }
        message = { content: last.content, attachments: last.attachments, ...(files ? { files } : {}), slideIndex: last.slideIndex };
      }
      return { status: "stopped", versionId: fresh.currentVersionId, changedAt: fresh.updatedAt.toISOString(), message };
    }

    const state = lockState(fresh, userId, now);
    if (typeof state === "object" && "heldBy" in state) return { status: "forbidden" };
    const turnStatus = o.messageId ? await turnStatusOf(deckId, o.messageId, tx) : undefined;
    return { status: "already_free", versionId: fresh.currentVersionId, changedAt: fresh.updatedAt.toISOString(), ...(turnStatus ? { turnStatus } : {}) };
  });

  if (result.status === "stopped") abortLocalTurns(deckId, userId, token);
  return result;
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
  if (state === "mine") return { state, ...held, token: deck.lockedUntil.toISOString() };
  const name = await lockHolderName(deck.id);
  return { state: "held", ...(name ? { name } : {}), ...held };
}

/** What a turn that cannot take the lock tells its author. */
export const busyMessage = (holder: string | null): Message => (holder ? msg("page.busyBy", { name: holder }) : msg("page.busy"));
