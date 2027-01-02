"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, CornerUpLeft, Paperclip, X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import type { LockView } from "@/lib/pages/lock";
import { sentence, type Message } from "@/lib/i18n/errors";
import {
  isClaimedByOther,
  priorTurnOutcome,
  queuedAlreadyArrived,
  queuedKey,
  readQueuedResult,
  releaseClaimQueued,
  tryClaimQueued,
  writeQueued,
  type MinimalMessage,
  type QueuedAttachment,
  type QueuedMessage,
} from "@/lib/queued-message";

export type QueuedSendResult = {
  accepted: boolean;
  reason?: Message | null;
  superseded?: boolean;
  /** True when POST /chat dropped before receiving SSE `turn`, so the server may already have stored it. */
  uncertain?: boolean;
};

const getStore = () => localStorage;

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function sha256Hex(text: string): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/**
 * Shared queued-message state machine for PageStudio and SlidesStudio:
 * - Holds at most 1 follow-up message in localStorage per (userId, deckId), falling back to in-tab memory when
 *   localStorage is disabled or full.
 * - Syncs across tabs via `storage` events and coordinates single-send via localStorage claim + server lock.
 * - Auto-sends once when the user's own running turn finishes (done or answer-only), including after reload or in a
 *   second tab (level-triggered reconciliation so router.refresh() never cancels an in-flight turn check).
 * - Switches to manual decision mode (Send / Put back / ×) when the prior turn fails, is stopped, is held by someone
 *   else, or when an auto-send attempt is rejected (no infinite retries).
 */
export function useQueuedMessage(opts: {
  deckId: string;
  userId: string;
  canEdit: boolean;
  ownStreaming: boolean;
  lock: LockView;
  messages: MinimalMessage[];
  fire: (item: QueuedMessage) => Promise<QueuedSendResult>;
  onConfirmedArrived?: () => void;
}) {
  const { deckId, userId, canEdit, ownStreaming, lock, messages } = opts;
  const tabIdRef = useRef<string>("");
  if (!tabIdRef.current) tabIdRef.current = newId();

  const [queued, setQueued] = useState<QueuedMessage | null>(null);
  const [fullNotice, setFullNotice] = useState(false);
  const sendingIdRef = useRef<string | null>(null);
  const verifyingIdRef = useRef<string | null>(null);
  const inMemoryOnlyRef = useRef(false);
  const unmountedRef = useRef(false);
  const seenMineMessagesRef = useRef<MinimalMessage[] | null>(null);
  const latest = useRef(opts);
  latest.current = opts;
  const queuedRef = useRef<QueuedMessage | null>(null);
  queuedRef.current = queued;

  useEffect(() => {
    unmountedRef.current = false;
    return () => { unmountedRef.current = true; };
  }, []);

  const readCurrent = useCallback((uid = latest.current.userId, did = latest.current.deckId): QueuedMessage | null => {
    if (inMemoryOnlyRef.current) return queuedRef.current;
    const res = readQueuedResult(getStore, uid, did);
    if (!res.ok) {
      inMemoryOnlyRef.current = true;
      return queuedRef.current;
    }
    return res.item;
  }, []);

  const commit = useCallback((next: QueuedMessage | null) => {
    queuedRef.current = next;
    setQueued(next);
    if (!next) setFullNotice(false);
    if (canEdit) {
      const ok = writeQueued(getStore, userId, deckId, next);
      inMemoryOnlyRef.current = !ok;
    }
  }, [canEdit, userId, deckId]);

  const dispatchQueued = useCallback(async (item: QueuedMessage, source: "auto" | "manual") => {
    const { canEdit: editable, userId: uid, deckId: did, messages: msgs, fire, onConfirmedArrived } = latest.current;
    if (!editable) return;
    if (sendingIdRef.current === item.id) return;

    const stored = readCurrent(uid, did);
    if (!stored || stored.id !== item.id) {
      queuedRef.current = stored;
      setQueued(stored);
      return;
    }
    if (source === "auto" && stored.mode !== "auto") {
      queuedRef.current = stored;
      setQueued(stored);
      return;
    }

    // If a prior send dropped before SSE `turn` arrived, verify on the server before retrying so we never double-send.
    let target = stored;
    if (stored.uncertain) {
      sendingIdRef.current = item.id;
      try {
        const sha = await sha256Hex(stored.message);
        if (!sha) return;
        const qs = new URLSearchParams({ sha });
        if (stored.uncertain.afterMessageId) qs.set("after", stored.uncertain.afterMessageId);
        const res = await fetch(`/api/pages/${did}/lock?${qs.toString()}`, { cache: "no-store" });
        if (!res.ok) return;
        const view = (await res.json().catch(() => null)) as LockView | null;
        if (!view || unmountedRef.current) return;
        if (view.arrived === true) {
          releaseClaimQueued(getStore, uid, did, item.id, tabIdRef.current);
          commit(null);
          onConfirmedArrived?.();
          return;
        }
        if (view.arrived !== false || view.state !== "free") return;
        target = { ...stored, uncertain: null };
      } catch {
        return;
      } finally {
        if (sendingIdRef.current === item.id) sendingIdRef.current = null;
      }
    }

    if (!tryClaimQueued(getStore, uid, did, item.id, tabIdRef.current, Date.now(), inMemoryOnlyRef.current)) return;

    sendingIdRef.current = item.id;
    const afterMessageId = msgs.findLast((m) => !m.id.startsWith("local-"))?.id ?? null;
    const marked: QueuedMessage = {
      ...target,
      reason: null,
      uncertain: null,
      inFlight: { tabId: tabIdRef.current, afterMessageId, startedAt: Date.now() },
    };
    commit(marked);

    try {
      const result = await fire(marked);
      if (result.accepted) {
        releaseClaimQueued(getStore, uid, did, item.id, tabIdRef.current);
        const now = readCurrent(uid, did);
        if (!now || now.id === item.id) commit(null);
        return;
      }
      if (result.superseded || (!inMemoryOnlyRef.current && isClaimedByOther(getStore, uid, did, item.id, tabIdRef.current))) {
        const now = readCurrent(uid, did);
        const next = now && now.id !== item.id ? now : null;
        queuedRef.current = next;
        setQueued(next);
        return;
      }
      // Rejected (lock, network, etc.): keep message in manual mode and never retry infinitely.
      releaseClaimQueued(getStore, uid, did, item.id, tabIdRef.current);
      const now = readCurrent(uid, did);
      if (now && now.id === item.id) {
        commit({
          ...now,
          mode: "manual",
          inFlight: null,
          reason: result.reason ?? null,
          uncertain: result.uncertain ? { afterMessageId } : null,
        });
      }
    } catch {
      releaseClaimQueued(getStore, uid, did, item.id, tabIdRef.current);
      const now = readCurrent(uid, did);
      if (now && now.id === item.id) {
        commit({
          ...now,
          mode: "manual",
          inFlight: null,
          reason: null,
          uncertain: { afterMessageId },
        });
      }
    } finally {
      if (sendingIdRef.current === item.id) sendingIdRef.current = null;
    }
  }, [commit, readCurrent]);

  // Hydrate from localStorage on mount (or when userId/deckId changes).
  useEffect(() => {
    inMemoryOnlyRef.current = false;
    seenMineMessagesRef.current = null;
    if (!canEdit) {
      queuedRef.current = null;
      setQueued(null);
      setFullNotice(false);
      return;
    }
    const res = readQueuedResult(getStore, userId, deckId);
    if (!res.ok) {
      inMemoryOnlyRef.current = true;
      return;
    }
    const stored = res.item;
    if (!stored) {
      queuedRef.current = null;
      setQueued(null);
      return;
    }
    const { messages: msgs, lock: initialLock } = latest.current;
    if (queuedAlreadyArrived(msgs, stored, initialLock)) {
      writeQueued(getStore, userId, deckId, null);
      queuedRef.current = null;
      setQueued(null);
      return;
    }
    // Clear stale inFlight marker from a prior tab reload if the message did not arrive on the server.
    const clean: QueuedMessage = stored.inFlight && !isClaimedByOther(getStore, userId, deckId, stored.id, tabIdRef.current)
      ? { ...stored, inFlight: null }
      : stored;
    commit(clean);
  }, [canEdit, userId, deckId, commit]);

  // Keep queued state in sync across multiple tabs of the same browser.
  useEffect(() => {
    if (!canEdit) return;
    const key = queuedKey(userId, deckId);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key) return;
      const res = readQueuedResult(getStore, userId, deckId);
      if (!res.ok) return;
      inMemoryOnlyRef.current = false;
      queuedRef.current = res.item;
      setQueued(res.item);
      if (!res.item) setFullNotice(false);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [canEdit, userId, deckId]);

  // Level-triggered reconciliation whenever lock state, messages, or queued item changes:
  // handles reload, closed-and-reopened tab, and second-tab polling without edge-trigger drops on router.refresh().
  useEffect(() => {
    if (lock.state === "mine") {
      seenMineMessagesRef.current = messages;
    } else if (seenMineMessagesRef.current && seenMineMessagesRef.current !== messages) {
      seenMineMessagesRef.current = null;
    }

    if (!canEdit || ownStreaming || !queued) return;

    if (queuedAlreadyArrived(messages, queued, lock)) {
      commit(null);
      return;
    }

    if (queued.mode !== "auto") return;

    if (lock.state === "held") {
      commit({ ...queued, mode: "manual", inFlight: null });
      return;
    }

    if (lock.state === "mine") {
      const nextMsgId = queued.waitForMessageId ?? lock.messageId ?? null;
      const nextToken = queued.waitForToken ?? lock.token ?? null;
      if (nextMsgId !== queued.waitForMessageId || nextToken !== queued.waitForToken) {
        commit({ ...queued, waitForMessageId: nextMsgId, waitForToken: nextToken });
      }
      return;
    }

    // lock.state === "free" && queued.mode === "auto" && !ownStreaming
    if (queued.waitForMessageId) {
      const itemId = queued.id;
      if (verifyingIdRef.current === itemId || sendingIdRef.current === itemId) return;
      verifyingIdRef.current = itemId;
      void fetch(`/api/pages/${deckId}/lock?messageId=${encodeURIComponent(queued.waitForMessageId)}`, { cache: "no-store" })
        .then((r) => (r.ok ? (r.json().catch(() => null) as Promise<LockView | null>) : null))
        .then((view) => {
          if (unmountedRef.current || !view) return;
          const latestItem = readCurrent(userId, deckId);
          if (!latestItem || latestItem.id !== itemId || latestItem.mode !== "auto") return;
          if (view.state !== "free") return;
          if (view.turnStatus === "saved") void dispatchQueued(latestItem, "auto");
          else commit({ ...latestItem, mode: "manual", inFlight: null });
        })
        .catch(() => {})
        .finally(() => {
          if (verifyingIdRef.current === itemId) verifyingIdRef.current = null;
        });
      return;
    }

    const outcome = priorTurnOutcome(messages, queued);
    if (outcome === "succeeded") {
      void dispatchQueued(queued, "auto");
    } else if (outcome === "failed" || outcome === "stopped") {
      commit({ ...queued, mode: "manual", inFlight: null });
    } else if (seenMineMessagesRef.current !== messages) {
      // Messages are already up-to-date (not waiting for router.refresh() after a mine->free transition).
      commit({ ...queued, mode: "manual", inFlight: null });
    }
  }, [lock, messages, queued, canEdit, ownStreaming, userId, deckId, commit, dispatchQueued, readCurrent]);

  const enqueue = useCallback((input: {
    message: string;
    attachments: QueuedAttachment[];
    slideIndex: number | null;
    waitForMessageId: string | null;
    waitForToken: string | null;
    lockState: LockView["state"];
    ownTurn: boolean;
  }): boolean => {
    if (!canEdit) return false;
    const existing = readCurrent(userId, deckId);
    if (existing) {
      queuedRef.current = existing;
      setQueued(existing);
      setFullNotice(true);
      return false;
    }
    const baseUserCount = latest.current.messages.filter((m) => m.role === "user" && !m.id.startsWith("local-")).length;
    const mode: "auto" | "manual" = input.ownTurn || input.lockState === "mine" ? "auto" : "manual";
    const item: QueuedMessage = {
      id: newId(),
      message: input.message,
      attachments: input.attachments,
      slideIndex: input.slideIndex,
      mode,
      waitForMessageId: input.waitForMessageId,
      waitForToken: input.waitForToken,
      baseUserCount,
      createdAt: Date.now(),
    };
    setFullNotice(false);
    commit(item);
    return true;
  }, [canEdit, userId, deckId, commit, readCurrent]);

  const remove = useCallback(() => {
    const current = readCurrent(userId, deckId);
    if (current) releaseClaimQueued(getStore, userId, deckId, current.id, tabIdRef.current);
    commit(null);
  }, [userId, deckId, commit, readCurrent]);

  const attachTurnInfo = useCallback((messageId: string | null, token: string | null) => {
    const current = readCurrent(userId, deckId);
    if (!current || current.mode !== "auto") return;
    if (current.waitForMessageId && current.waitForToken) return;
    commit({
      ...current,
      waitForMessageId: current.waitForMessageId ?? messageId,
      waitForToken: current.waitForToken ?? token,
    });
  }, [userId, deckId, commit, readCurrent]);

  const onTurnSucceeded = useCallback(() => {
    const current = readCurrent(userId, deckId);
    if (!current || current.mode !== "auto") return;
    void dispatchQueued(current, "auto");
  }, [userId, deckId, dispatchQueued, readCurrent]);

  const onTurnFailedOrStopped = useCallback(() => {
    const current = readCurrent(userId, deckId);
    if (!current || current.mode !== "auto") return;
    commit({ ...current, mode: "manual" });
  }, [userId, deckId, commit, readCurrent]);

  const sendNow = useCallback(() => {
    const current = readCurrent(userId, deckId);
    if (!current) return;
    void dispatchQueued(current, "manual");
  }, [userId, deckId, dispatchQueued, readCurrent]);

  const clearFullNotice = useCallback(() => setFullNotice(false), []);

  const isSuperseded = useCallback((id: string) => {
    const current = readCurrent(userId, deckId);
    return !current || current.id !== id || (!inMemoryOnlyRef.current && isClaimedByOther(getStore, userId, deckId, id, tabIdRef.current));
  }, [userId, deckId, readCurrent]);

  return {
    queued,
    fullNotice,
    clearFullNotice,
    enqueue,
    remove,
    attachTurnInfo,
    onTurnSucceeded,
    onTurnFailedOrStopped,
    sendNow,
    isSuperseded,
    acceptNow: (id: string) => {
      releaseClaimQueued(getStore, userId, deckId, id, tabIdRef.current);
      const current = readCurrent(userId, deckId);
      if (!current || current.id === id) commit(null);
    },
  };
}

/** Compact queued-message bar rendered directly below the composer capsule. */
export function QueuedBar({ item, fullNotice, disabled = false, onSend, onPutBack, onRemove }: {
  item: QueuedMessage | null;
  fullNotice: boolean;
  disabled?: boolean;
  onSend: () => void;
  onPutBack?: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  if (!item && !fullNotice) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {fullNotice && (
        <p role="alert" className="px-2 text-xs text-muted">
          {t("最多排 1 句，请先等这条发出或点 × 去掉。")}
        </p>
      )}
      {item && (
        <div className="flex items-start gap-2 rounded-2xl border border-line bg-surface px-3 py-2 text-xs">
          <div className="min-w-0 flex-1">
            {item.slideIndex !== null && (
              <div className="mb-0.5 text-[11px] text-muted">{t("第 {n} 页", { n: item.slideIndex + 1 })}</div>
            )}
            <p className="line-clamp-2 break-words text-text" title={item.message}>{item.message}</p>
            {item.attachments.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {item.attachments.map((a) => (
                  <span key={a.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-background px-2 py-0.5 text-[11px] text-muted">
                    <Paperclip size={11} className="shrink-0" />
                    <span className="truncate">{a.name}</span>
                  </span>
                ))}
              </div>
            )}
            {item.reason && (
              <p role="alert" className="mt-1 text-[11px] text-muted">{sentence(lang, item.reason)}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {item.mode === "manual" && (
              <>
                <button type="button" onClick={onSend} disabled={disabled} aria-label={t("立即发送")}
                  className="flex size-10 touch-manipulation items-center justify-center rounded-full bg-text text-white hover:opacity-90 disabled:cursor-not-allowed disabled:bg-send sm:size-8">
                  <ArrowUp size={15} strokeWidth={2.5} />
                </button>
                {onPutBack && (
                  <button type="button" onClick={onPutBack} aria-label={t("放回输入框")} title={t("放回输入框")}
                    className="flex size-10 touch-manipulation items-center justify-center rounded-full text-muted hover:bg-hover sm:size-8">
                    <CornerUpLeft size={15} />
                  </button>
                )}
              </>
            )}
            <button type="button" onClick={onRemove} aria-label={t("取消排队")}
              className="flex size-10 touch-manipulation items-center justify-center rounded-full text-muted hover:bg-hover sm:size-8">
              <X size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
