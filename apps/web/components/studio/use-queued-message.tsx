"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Paperclip, X } from "lucide-react";
import { useLang, useT } from "@/components/i18n";
import type { LockView } from "@/lib/pages/lock";
import { sentence, type Message } from "@/lib/i18n/errors";
import {
  isClaimedByOther,
  priorTurnOutcome,
  queuedAlreadyArrived,
  queuedKey,
  readQueued,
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
};

const getStore = () => localStorage;

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Shared queued-message state machine for PageStudio and SlidesStudio:
 * - Holds at most 1 follow-up message in localStorage per (userId, deckId).
 * - Syncs across tabs via `storage` events and coordinates single-send via localStorage claim + server lock.
 * - Auto-sends once when the user's own running turn finishes (done or answer-only), including after reload.
 * - Switches to manual decision mode (Send / ×) when the prior turn fails, is stopped, is held by someone else,
 *   or when an auto-send attempt is rejected (no infinite retries).
 */
export function useQueuedMessage(opts: {
  deckId: string;
  userId: string;
  canEdit: boolean;
  ownStreaming: boolean;
  lock: LockView;
  messages: MinimalMessage[];
  fire: (item: QueuedMessage) => Promise<QueuedSendResult>;
}) {
  const { deckId, userId, canEdit, ownStreaming, lock, messages } = opts;
  const tabIdRef = useRef<string>("");
  if (!tabIdRef.current) tabIdRef.current = newId();

  const [queued, setQueued] = useState<QueuedMessage | null>(null);
  const [fullNotice, setFullNotice] = useState(false);
  const sendingIdRef = useRef<string | null>(null);
  const latest = useRef(opts);
  latest.current = opts;
  const queuedRef = useRef<QueuedMessage | null>(null);
  queuedRef.current = queued;

  const commit = useCallback((next: QueuedMessage | null) => {
    queuedRef.current = next;
    setQueued(next);
    if (!next) setFullNotice(false);
    if (canEdit) writeQueued(getStore, userId, deckId, next);
  }, [canEdit, userId, deckId]);

  const dispatchQueued = useCallback(async (item: QueuedMessage, source: "auto" | "manual") => {
    const { canEdit: editable, userId: uid, deckId: did, messages: msgs, fire } = latest.current;
    if (!editable) return;
    if (sendingIdRef.current === item.id) return;

    const stored = readQueued(getStore, uid, did);
    if (!stored || stored.id !== item.id) {
      setQueued(stored);
      return;
    }
    if (source === "auto" && stored.mode !== "auto") {
      setQueued(stored);
      return;
    }
    if (!tryClaimQueued(getStore, uid, did, item.id, tabIdRef.current)) return;

    sendingIdRef.current = item.id;
    const afterMessageId = msgs.findLast((m) => !m.id.startsWith("local-"))?.id ?? null;
    const marked: QueuedMessage = {
      ...stored,
      reason: null,
      inFlight: { tabId: tabIdRef.current, afterMessageId, startedAt: Date.now() },
    };
    writeQueued(getStore, uid, did, marked);
    queuedRef.current = marked;
    setQueued(marked);

    try {
      const result = await fire(marked);
      if (result.accepted) {
        releaseClaimQueued(getStore, uid, did, item.id, tabIdRef.current);
        const now = readQueued(getStore, uid, did);
        if (!now || now.id === item.id) commit(null);
        return;
      }
      if (result.superseded || isClaimedByOther(getStore, uid, did, item.id, tabIdRef.current)) {
        const now = readQueued(getStore, uid, did);
        setQueued(now && now.id !== item.id ? now : null);
        return;
      }
      // Rejected (lock, network, etc.): keep message in manual mode and never retry infinitely.
      releaseClaimQueued(getStore, uid, did, item.id, tabIdRef.current);
      const now = readQueued(getStore, uid, did);
      if (now && now.id === item.id) {
        commit({ ...now, mode: "manual", inFlight: null, reason: result.reason ?? null });
      }
    } catch {
      releaseClaimQueued(getStore, uid, did, item.id, tabIdRef.current);
      const now = readQueued(getStore, uid, did);
      if (now && now.id === item.id) {
        commit({ ...now, mode: "manual", inFlight: null, reason: null });
      }
    } finally {
      if (sendingIdRef.current === item.id) sendingIdRef.current = null;
    }
  }, [commit]);

  // Hydrate from localStorage on mount (or when userId/deckId changes) and reconcile reload / close-reopen state.
  useEffect(() => {
    if (!canEdit) {
      setQueued(null);
      setFullNotice(false);
      return;
    }
    const stored = readQueued(getStore, userId, deckId);
    if (!stored) {
      setQueued(null);
      return;
    }
    const { messages: msgs, lock: initialLock } = latest.current;
    if (queuedAlreadyArrived(msgs, stored, initialLock)) {
      writeQueued(getStore, userId, deckId, null);
      setQueued(null);
      return;
    }

    // Clear stale inFlight marker from a prior tab reload if the message did not arrive on the server.
    const clean: QueuedMessage = stored.inFlight && !isClaimedByOther(getStore, userId, deckId, stored.id, tabIdRef.current)
      ? { ...stored, inFlight: null }
      : stored;

    if (clean.mode === "auto") {
      if (initialLock.state === "free") {
        const outcome = priorTurnOutcome(msgs, clean);
        if (outcome === "succeeded") {
          commit(clean);
          void dispatchQueued(clean, "auto");
          return;
        }
        commit({ ...clean, mode: "manual", inFlight: null });
        return;
      }
      if (initialLock.state === "held") {
        commit({ ...clean, mode: "manual", inFlight: null });
        return;
      }
      // initialLock.state === "mine": backfill waitForMessageId / waitForToken if missing.
      const lastServerUser = msgs.findLast((m) => m.role === "user" && !m.id.startsWith("local-"))?.id ?? null;
      const updated: QueuedMessage = {
        ...clean,
        waitForMessageId: clean.waitForMessageId ?? initialLock.messageId ?? lastServerUser,
        waitForToken: clean.waitForToken ?? initialLock.token ?? null,
      };
      commit(updated);
      return;
    }

    commit(clean);
  }, [canEdit, userId, deckId, commit, dispatchQueued]);

  // Keep queued state in sync across multiple tabs of the same browser.
  useEffect(() => {
    if (!canEdit) return;
    const key = queuedKey(userId, deckId);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key) return;
      const next = readQueued(getStore, userId, deckId);
      queuedRef.current = next;
      setQueued(next);
      if (!next) setFullNotice(false);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [canEdit, userId, deckId]);

  // Observe lock transitions discovered via polling (e.g. after reload or in a second tab).
  const prevLockState = useRef(lock.state);
  useEffect(() => {
    const prev = prevLockState.current;
    prevLockState.current = lock.state;
    if (!canEdit || ownStreaming) return;
    const current = readQueued(getStore, userId, deckId);
    if (!current) return;

    if (prev === "held" && lock.state === "free") {
      if (current.mode === "auto") commit({ ...current, mode: "manual" });
      return;
    }

    if (prev === "mine" && lock.state === "free" && current.mode === "auto") {
      if (current.waitForMessageId) {
        let cancelled = false;
        void fetch(`/api/pages/${deckId}/lock?messageId=${encodeURIComponent(current.waitForMessageId)}`, { cache: "no-store" })
          .then((r) => (r.ok ? (r.json().catch(() => null) as Promise<LockView | null>) : null))
          .then((view) => {
            if (cancelled || !view) return;
            const latestItem = readQueued(getStore, userId, deckId);
            if (!latestItem || latestItem.id !== current.id || latestItem.mode !== "auto") return;
            if (view.state !== "free") return;
            if (view.turnStatus === "saved") void dispatchQueued(latestItem, "auto");
            else commit({ ...latestItem, mode: "manual" });
          })
          .catch(() => {});
        return () => { cancelled = true; };
      }
      const outcome = priorTurnOutcome(messages, current);
      if (outcome === "succeeded") void dispatchQueued(current, "auto");
      else if (outcome === "failed" || outcome === "stopped") commit({ ...current, mode: "manual" });
    }
  }, [lock.state, canEdit, ownStreaming, userId, deckId, messages, commit, dispatchQueued]);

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
    const existing = readQueued(getStore, userId, deckId);
    if (existing) {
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
  }, [canEdit, userId, deckId, commit]);

  const remove = useCallback(() => {
    const current = readQueued(getStore, userId, deckId);
    if (current) releaseClaimQueued(getStore, userId, deckId, current.id, tabIdRef.current);
    commit(null);
  }, [userId, deckId, commit]);

  const attachTurnInfo = useCallback((messageId: string | null, token: string | null) => {
    const current = readQueued(getStore, userId, deckId);
    if (!current || current.mode !== "auto") return;
    if (current.waitForMessageId && current.waitForToken) return;
    commit({
      ...current,
      waitForMessageId: current.waitForMessageId ?? messageId,
      waitForToken: current.waitForToken ?? token,
    });
  }, [userId, deckId, commit]);

  const onTurnSucceeded = useCallback(() => {
    const current = readQueued(getStore, userId, deckId);
    if (!current || current.mode !== "auto") return;
    void dispatchQueued(current, "auto");
  }, [userId, deckId, dispatchQueued]);

  const onTurnFailedOrStopped = useCallback(() => {
    const current = readQueued(getStore, userId, deckId);
    if (!current || current.mode !== "auto") return;
    commit({ ...current, mode: "manual" });
  }, [userId, deckId, commit]);

  const sendNow = useCallback(() => {
    const current = readQueued(getStore, userId, deckId);
    if (!current) return;
    void dispatchQueued(current, "manual");
  }, [userId, deckId, dispatchQueued]);

  const clearFullNotice = useCallback(() => setFullNotice(false), []);

  const isSuperseded = useCallback((id: string) => {
    const current = readQueued(getStore, userId, deckId);
    return !current || current.id !== id || isClaimedByOther(getStore, userId, deckId, id, tabIdRef.current);
  }, [userId, deckId]);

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
      const current = readQueued(getStore, userId, deckId);
      if (!current || current.id === id) commit(null);
    },
  };
}

/** Compact queued-message bar rendered directly below the composer capsule. */
export function QueuedBar({ item, fullNotice, disabled = false, onSend, onRemove }: {
  item: QueuedMessage | null;
  fullNotice: boolean;
  disabled?: boolean;
  onSend: () => void;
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
              <button type="button" onClick={onSend} disabled={disabled} aria-label={t("立即发送")}
                className="flex size-7 items-center justify-center rounded-full bg-text text-white hover:opacity-90 disabled:cursor-not-allowed disabled:bg-send">
                <ArrowUp size={14} strokeWidth={2.5} />
              </button>
            )}
            <button type="button" onClick={onRemove} aria-label={t("取消排队")}
              className="flex size-7 items-center justify-center rounded-full text-muted hover:bg-hover">
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
