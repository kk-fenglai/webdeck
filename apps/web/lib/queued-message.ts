import { arrived } from "@/lib/unsent";
import type { LockView } from "@/lib/pages/lock";
import type { Message } from "@/lib/i18n/errors";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const QUEUED_CLAIM_TTL_MS = 30_000;

export type QueuedAttachment = { id: string; name: string };
export type QueuedInFlight = { tabId: string; afterMessageId: string | null; startedAt: number };

/**
 * One follow-up message queued while an AI turn is running. Stored in localStorage per (userId, deckId) so it
 * survives reloads and closed tabs without a database migration, and never leaks across accounts or projects.
 */
export type QueuedMessage = {
  id: string;
  message: string;
  attachments: QueuedAttachment[];
  /** Selected slide index at queueing time (slides studio only; null for free pages or whole deck). */
  slideIndex: number | null;
  /** "auto": send once when the current own turn succeeds; "manual": wait for user to send or remove. */
  mode: "auto" | "manual";
  /** Server user message id of the running turn being waited on, when known. */
  waitForMessageId: string | null;
  /** Server lock token (ISO lockedUntil) of the running turn being waited on, when known. */
  waitForToken: string | null;
  /** Number of server user messages before the running turn (fallback when waitForMessageId is not yet known). */
  baseUserCount: number;
  /** Rejection reason if an auto-send attempt was refused. */
  reason?: Message | null;
  /** Set while a tab is actively sending POST /chat for this queued item. */
  inFlight?: QueuedInFlight | null;
  /** Set when a prior POST /chat dropped before SSE `turn` arrived; manual retry must probe server first. */
  uncertain?: { afterMessageId: string | null } | null;
  createdAt: number;
};

export type QueuedClaim = { id: string; tabId: string; claimedAt: number };

export const queuedKey = (userId: string, deckId: string) => `webdeck:queued:${userId}:${deckId}`;
export const queuedClaimKey = (userId: string, deckId: string) => `webdeck:queued-claim:${userId}:${deckId}`;

function parseMessage(v: unknown): Message | null {
  if (!v || typeof v !== "object") return null;
  const m = v as { code?: unknown; params?: unknown };
  if (typeof m.code !== "string" || !m.code) return null;
  return (m.params && typeof m.params === "object"
    ? { code: m.code, params: m.params }
    : { code: m.code }) as Message;
}

export function parseQueued(value: unknown): QueuedMessage | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<QueuedMessage>;
  if (typeof v.id !== "string" || !v.id || typeof v.message !== "string" || !v.message.trim()) return null;
  if (v.mode !== "auto" && v.mode !== "manual") return null;
  const attachments = Array.isArray(v.attachments)
    ? v.attachments.filter((a): a is QueuedAttachment => Boolean(a && typeof a.id === "string" && typeof a.name === "string"))
    : [];
  const slideIndex = typeof v.slideIndex === "number" && Number.isInteger(v.slideIndex) && v.slideIndex >= 0 ? v.slideIndex : null;
  const waitForMessageId = typeof v.waitForMessageId === "string" && v.waitForMessageId ? v.waitForMessageId : null;
  const waitForToken = typeof v.waitForToken === "string" && v.waitForToken ? v.waitForToken : null;
  const baseUserCount = typeof v.baseUserCount === "number" && Number.isFinite(v.baseUserCount) ? v.baseUserCount : 0;
  const reason = parseMessage(v.reason);
  const rawInFlight = v.inFlight && typeof v.inFlight === "object" ? (v.inFlight as Partial<QueuedInFlight>) : null;
  const inFlight: QueuedInFlight | null =
    rawInFlight && typeof rawInFlight.tabId === "string" && typeof rawInFlight.startedAt === "number"
      ? {
          tabId: rawInFlight.tabId,
          afterMessageId: typeof rawInFlight.afterMessageId === "string" ? rawInFlight.afterMessageId : null,
          startedAt: rawInFlight.startedAt,
        }
      : null;
  const rawUncertain = v.uncertain && typeof v.uncertain === "object" ? (v.uncertain as { afterMessageId?: unknown }) : null;
  const uncertain: { afterMessageId: string | null } | null = rawUncertain
    ? { afterMessageId: typeof rawUncertain.afterMessageId === "string" ? rawUncertain.afterMessageId : null }
    : null;
  return {
    id: v.id,
    message: v.message,
    attachments,
    slideIndex,
    mode: v.mode,
    waitForMessageId,
    waitForToken,
    baseUserCount,
    ...(reason ? { reason } : {}),
    ...(inFlight ? { inFlight } : {}),
    ...(uncertain ? { uncertain } : {}),
    createdAt: typeof v.createdAt === "number" && Number.isFinite(v.createdAt) ? v.createdAt : 0,
  };
}

export function readQueuedResult(store: () => Store, userId: string, deckId: string): { ok: true; item: QueuedMessage | null } | { ok: false } {
  try {
    const raw = store().getItem(queuedKey(userId, deckId));
    return { ok: true, item: raw === null ? null : parseQueued(JSON.parse(raw)) };
  } catch {
    return { ok: false };
  }
}

export function readQueued(store: () => Store, userId: string, deckId: string): QueuedMessage | null {
  const res = readQueuedResult(store, userId, deckId);
  return res.ok ? res.item : null;
}

export function writeQueued(store: () => Store, userId: string, deckId: string, item: QueuedMessage | null): boolean {
  const key = queuedKey(userId, deckId);
  try {
    if (item === null) {
      store().removeItem(key);
      return true;
    }
    const serialized = JSON.stringify(item);
    store().setItem(key, serialized);
    return store().getItem(key) === serialized;
  } catch {
    try { store().removeItem(key); } catch { /* storage unavailable */ }
    return false;
  }
}

export function readQueuedClaim(store: () => Store, userId: string, deckId: string): QueuedClaim | null {
  try {
    const raw = store().getItem(queuedClaimKey(userId, deckId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<QueuedClaim> | null;
    if (!v || typeof v.id !== "string" || typeof v.tabId !== "string" || typeof v.claimedAt !== "number") return null;
    return { id: v.id, tabId: v.tabId, claimedAt: v.claimedAt };
  } catch {
    return null;
  }
}

/**
 * Best-effort cross-tab claim so two tabs on the same project do not both fire the same queued item.
 * The server's atomic lock provides the hard guarantee if two tabs still race within the same millisecond.
 */
export function tryClaimQueued(store: () => Store, userId: string, deckId: string, id: string, tabId: string, now = Date.now(), inMemoryOnly = false): boolean {
  if (!inMemoryOnly) {
    const res = readQueuedResult(store, userId, deckId);
    if (res.ok && (!res.item || res.item.id !== id)) return false;
  }
  const claim = readQueuedClaim(store, userId, deckId);
  if (claim && claim.id === id && claim.tabId !== tabId && now - claim.claimedAt < QUEUED_CLAIM_TTL_MS) return false;
  try {
    store().setItem(queuedClaimKey(userId, deckId), JSON.stringify({ id, tabId, claimedAt: now } satisfies QueuedClaim));
    return true;
  } catch {
    return true;
  }
}

export function isClaimedByOther(store: () => Store, userId: string, deckId: string, id: string, tabId: string, now = Date.now()): boolean {
  const claim = readQueuedClaim(store, userId, deckId);
  return Boolean(claim && claim.id === id && claim.tabId !== tabId && now - claim.claimedAt < QUEUED_CLAIM_TTL_MS);
}

export function releaseClaimQueued(store: () => Store, userId: string, deckId: string, id: string, tabId: string): void {
  const claim = readQueuedClaim(store, userId, deckId);
  if (!claim || claim.id !== id || claim.tabId !== tabId) return;
  try {
    store().removeItem(queuedClaimKey(userId, deckId));
  } catch { /* storage unavailable */ }
}

export type MinimalMessage = { id: string; role: "user" | "assistant"; content: string };

/** Whether this queued message already reached the server (from this tab before reload, or from another tab). */
export function queuedAlreadyArrived(messages: MinimalMessage[], item: QueuedMessage, lock: Pick<LockView, "state" | "token" | "messageId">): boolean {
  if (item.inFlight && arrived(messages, { message: item.message, after: item.inFlight.afterMessageId, files: [] })) {
    return true;
  }
  if (item.waitForMessageId) {
    const waitIdx = messages.findIndex((m) => m.id === item.waitForMessageId);
    if (waitIdx !== -1) {
      const rest = messages.slice(waitIdx + 1);
      const replyOffset = rest.findIndex((m) => m.role === "assistant");
      if (replyOffset !== -1 && rest.slice(replyOffset + 1).some((m) => m.role === "user" && m.content === item.message)) {
        return true;
      }
    }
  }
  if (lock.state === "mine" && item.waitForToken && lock.token && lock.token !== item.waitForToken) {
    const lastUser = messages.findLast((m) => m.role === "user");
    if (lastUser?.content === item.message) return true;
  }
  return false;
}

/** Classifies how the prior turn ended from the server message timeline after a reload. */
export function priorTurnOutcome(messages: MinimalMessage[], item: QueuedMessage): "succeeded" | "failed" | "stopped" | "unknown" {
  if (item.waitForMessageId) {
    const idx = messages.findIndex((m) => m.id === item.waitForMessageId);
    if (idx === -1) return "stopped";
    return messages[idx + 1]?.role === "assistant" ? "succeeded" : "failed";
  }
  let seenUsers = 0;
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role !== "user") continue;
    if (seenUsers === item.baseUserCount) {
      return messages[i + 1]?.role === "assistant" ? "succeeded" : "failed";
    }
    seenUsers++;
  }
  return "unknown";
}
