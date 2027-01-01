"use client";
import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { StudioMessage } from "@/components/slides-studio";
import type { Attachment } from "@/components/studio/sources";
import type { LockView, StoppedMessage, TurnStatus } from "@/lib/pages/lock";

export const DEFAULT_STOP_TIMEOUT_MS = 10_000;
let stopTimeoutMs = DEFAULT_STOP_TIMEOUT_MS;

/** Test hook to shorten the 10-second stop timeout without slow sleeps. */
export function setStopTimeoutMs(ms: number) {
  stopTimeoutMs = ms;
}

export type PendingStop = {
  text: string;
  files: { id: string; name: string }[];
  token: string;
  messageId: string | null;
  baseVersionId: string | null;
  baseChangedAt: string;
  baseUserCount?: number;
};

export type ActiveStopTurn = {
  seq: number;
  message: string;
  attachments: { id: string; name: string }[];
  before: StudioMessage[];
  token: string | null;
  messageId: string | null;
  baseVersionId: string | null;
  baseChangedAt: string;
  preStart: boolean;
  stopRequested: boolean;
  deleteStarted: boolean;
  chatEnded: boolean;
  stopped: boolean;
  restored: boolean;
};

export function mergeAttachments(now: Attachment[], restored: { id: string; name: string }[]): Attachment[] {
  if (!restored.length) return now;
  const have = new Set(now.map((a) => a.id).filter(Boolean));
  const add = restored.filter((a) => !have.has(a.id)).map((a) => ({ key: a.id, name: a.name, id: a.id, status: "ready" as const }));
  return add.length ? [...add, ...now] : now;
}

export function resolveRestoredFiles(message: StoppedMessage, files: Record<string, string>): { id: string; name: string }[] {
  if (message.files?.length) return message.files;
  return message.attachments.filter((id) => files[id]).map((id) => ({ id, name: files[id] }));
}

const pendingStopKey = (userId: string, deckId: string) => `webdeck:stop-pending:${userId}:${deckId}`;

function readPendingStop(userId: string, deckId: string): PendingStop | null {
  try {
    const raw = localStorage.getItem(pendingStopKey(userId, deckId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PendingStop> | null;
    if (!v || typeof v.text !== "string" || typeof v.token !== "string") return null;
    const files = Array.isArray(v.files)
      ? v.files.filter((f): f is { id: string; name: string } => Boolean(f && typeof f.id === "string" && typeof f.name === "string"))
      : [];
    return {
      text: v.text,
      files,
      token: v.token,
      messageId: typeof v.messageId === "string" && v.messageId ? v.messageId : null,
      baseVersionId: typeof v.baseVersionId === "string" ? v.baseVersionId : null,
      baseChangedAt: typeof v.baseChangedAt === "string" ? v.baseChangedAt : "",
      ...(typeof v.baseUserCount === "number" ? { baseUserCount: v.baseUserCount } : {}),
    };
  } catch {
    return null;
  }
}

function writePendingStop(userId: string, deckId: string, value: PendingStop | null) {
  const key = pendingStopKey(userId, deckId);
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
  }
}

function versionChanged(
  kind: "page" | "slides",
  next: { versionId?: string | null; changedAt?: string },
  base: { versionId: string | null; changedAt: string },
): boolean {
  if (kind === "page") return next.versionId !== undefined && next.versionId !== base.versionId;
  return Boolean(next.changedAt && base.changedAt && next.changedAt > base.changedAt);
}

async function fetchWithTimeout(url: string, init: RequestInit, ctrl: AbortController, timeoutMs: number): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const aborted = new Promise<never>((_, reject) => {
    const onAbort = () => reject(new DOMException("aborted", "AbortError"));
    if (ctrl.signal.aborted) {
      onAbort();
      return;
    }
    ctrl.signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => ctrl.abort(), timeoutMs);
  });
  try {
    return await Promise.race([fetch(url, { ...init, signal: ctrl.signal }), aborted]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Shared AI turn stop state machine for both PageStudio and SlidesStudio:
 * - Stashes prompt & attachments in localStorage before DELETE /lock so dropped responses survive retry and reload.
 * - Enforces a 10-second timeout on DELETE /lock, GET /lock, and pre-token stop waits.
 * - Immediately aborts in-flight stop requests and ignores late responses when AI finishes or errors.
 * - Never guesses "stopped" before the server confirms; waits for SSE `turn` token without dropping POST /chat.
 */
export function useTurnStop(opts: {
  kind: "page" | "slides";
  deckId: string;
  userId: string;
  canEdit: boolean;
  stopping: boolean;
  setStopping: Dispatch<SetStateAction<boolean>>;
  messages: StudioMessage[];
  files: Record<string, string>;
  lock: LockView;
  setLock: (view: LockView) => void;
  versionId: string | null;
  getChangedAt: () => string;
  onNewVersion: (nextVersionId: string | null) => void;
  setTurnNull: () => void;
  setTurnErrorNull: () => void;
  setMessages: Dispatch<SetStateAction<StudioMessage[]>>;
  restoreText: (text: string) => void;
  restoreAttachments: (files: { id: string; name: string }[]) => void;
  chatAbort: MutableRefObject<AbortController | null>;
  refresh: () => void;
  onStopped?: () => void;
}) {
  const { stopping, setStopping } = opts;
  const [stoppedNotice, setStoppedNotice] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);

  const turnSeq = useRef(0);
  const activeTurn = useRef<ActiveStopTurn | null>(null);
  const stopSeq = useRef(0);
  const stopAbort = useRef<AbortController | null>(null);
  const waitTurnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(opts);
  latest.current = opts;

  function clearWaitTimer() {
    if (waitTurnTimer.current !== null) {
      clearTimeout(waitTurnTimer.current);
      waitTurnTimer.current = null;
    }
  }

  function cancelPendingStop() {
    stopSeq.current++;
    clearWaitTimer();
    stopAbort.current?.abort();
    stopAbort.current = null;
    setStopping(false);
    setStopFailed(false);
  }

  function clearActiveTurn(entry: ActiveStopTurn) {
    if (activeTurn.current?.seq === entry.seq) {
      activeTurn.current = null;
      latest.current.setTurnNull();
      latest.current.chatAbort.current = null;
    }
  }

  function applyStopped(entry: ActiveStopTurn) {
    if (entry.restored) return;
    entry.restored = true;
    entry.stopped = true;
    clearActiveTurn(entry);
    latest.current.setTurnErrorNull();
    setStopFailed(false);
    latest.current.setMessages(entry.before);
    latest.current.restoreText(entry.message);
    latest.current.restoreAttachments(entry.attachments);
    setStoppedNotice(true);
    latest.current.onStopped?.();
  }

  // On initial mount after a reload, recover prompt & attachments if a prior DELETE /lock succeeded but its response was lost.
  const recovered = useRef(false);
  useEffect(() => {
    if (recovered.current || !latest.current.canEdit) return;
    recovered.current = true;
    const { userId, deckId, kind, lock, versionId, getChangedAt, messages } = latest.current;
    const pending = readPendingStop(userId, deckId);
    if (!pending) return;

    // Server still holds this exact turn's lock: keep pending so the user can retry Stop.
    if (lock.state === "mine" && lock.token === pending.token) return;

    // When we know this turn's exact server messageId, check it directly:
    // stopLock deletes the user message, while saved (including reply-only) and failed turns keep it —
    // even if a colleague saved a newer version / updatedAt before this reload.
    if (pending.messageId) {
      if (messages.some((m) => m.id === pending.messageId)) {
        writePendingStop(userId, deckId, null);
        return;
      }
      latest.current.restoreText(pending.text);
      latest.current.restoreAttachments(pending.files);
      writePendingStop(userId, deckId, null);
      return;
    }

    // Fallback for stashes without messageId: discard if a newer version / updatedAt or user message appeared.
    if (versionChanged(kind, { versionId, changedAt: getChangedAt() }, { versionId: pending.baseVersionId, changedAt: pending.baseChangedAt })) {
      writePendingStop(userId, deckId, null);
      return;
    }

    // Fallback for stashes without messageId: compare user message count / text.
    const hasMessageOnServer = pending.baseUserCount !== undefined
      ? messages.filter((m) => m.role === "user").length > pending.baseUserCount
      : messages.some(
          (m, idx) => m.role === "user" && m.content === pending.text && (idx === messages.length - 1 || messages[idx + 1]?.role === "assistant"),
        );
    if (hasMessageOnServer) {
      writePendingStop(userId, deckId, null);
      return;
    }

    latest.current.restoreText(pending.text);
    latest.current.restoreAttachments(pending.files);
    writePendingStop(userId, deckId, null);
  }, []);

  // If lock polling discovers our lock became free (e.g. SSE & DELETE response both dropped after server stopped),
  // ask the server directly when messageId is known so reply-only turns are never mistaken for stopped.
  const prevLockState = useRef(opts.lock.state);
  useEffect(() => {
    const prev = prevLockState.current;
    prevLockState.current = opts.lock.state;
    if (prev !== "mine" || opts.lock.state !== "free" || activeTurn.current || opts.stopping || !latest.current.canEdit) return;
    const { userId, deckId, kind, versionId, getChangedAt } = latest.current;
    const pending = readPendingStop(userId, deckId);
    if (!pending) return;

    const applyPollVerdict = (next: { versionId?: string | null; changedAt?: string; turnStatus?: TurnStatus }) => {
      if (activeTurn.current) return;
      const base = { versionId: pending.baseVersionId, changedAt: pending.baseChangedAt };
      const changed = versionChanged(kind, { versionId: next.versionId ?? versionId, changedAt: next.changedAt ?? getChangedAt() }, base);
      if (next.turnStatus === "saved" || next.turnStatus === "failed" || (next.turnStatus === undefined && changed)) {
        writePendingStop(userId, deckId, null);
        if (next.turnStatus === "saved" && changed) latest.current.onNewVersion(next.versionId ?? null);
        latest.current.refresh();
        return;
      }
      setStopFailed(false);
      latest.current.setTurnErrorNull();
      latest.current.restoreText(pending.text);
      latest.current.restoreAttachments(pending.files);
      setStoppedNotice(true);
      latest.current.onStopped?.();
      writePendingStop(userId, deckId, null);
    };

    if (pending.messageId && opts.lock.turnStatus === undefined) {
      let cancelled = false;
      void fetch(`/api/pages/${deckId}/lock?messageId=${encodeURIComponent(pending.messageId)}`, { cache: "no-store" })
        .then((res) => (res.ok ? (res.json().catch(() => null) as Promise<LockView | null>) : null))
        .then((view) => {
          if (cancelled || !view) return;
          applyPollVerdict(view);
        })
        .catch(() => {});
      return () => { cancelled = true; };
    }

    applyPollVerdict(opts.lock);
  }, [opts.lock, opts.stopping]);

  useEffect(() => () => {
    stopSeq.current++;
    clearWaitTimer();
    stopAbort.current?.abort();
    stopAbort.current = null;
  }, []);

  function buildPendingStop(token: string, active: ActiveStopTurn | null): PendingStop | null {
    const { userId, deckId, messages, files, lock, versionId, getChangedAt } = latest.current;
    if (active) {
      return {
        text: active.message,
        files: active.attachments,
        token,
        messageId: active.messageId,
        baseVersionId: active.baseVersionId,
        baseChangedAt: active.baseChangedAt,
        baseUserCount: active.before.filter((m) => m.role === "user").length,
      };
    }
    const existing = readPendingStop(userId, deckId);
    if (existing?.token === token) {
      if (!existing.messageId && lock.state === "mine" && lock.messageId) return { ...existing, messageId: lock.messageId };
      return existing;
    }
    const last = messages.at(-1);
    if (last?.role === "user") {
      return {
        text: last.content,
        files: last.attachments.map((a) => ({ id: a.id, name: a.name || files[a.id] || "" })).filter((a) => a.name),
        token,
        messageId: (lock.state === "mine" && lock.messageId) || (last.id && !last.id.startsWith("local-") ? last.id : null),
        baseVersionId: versionId,
        baseChangedAt: getChangedAt(),
        baseUserCount: Math.max(0, messages.filter((m) => m.role === "user").length - 1),
      };
    }
    return existing;
  }

  async function sendDeleteWithToken(token: string, active: ActiveStopTurn | null) {
    if (active) active.deleteStarted = true;
    const myStopSeq = ++stopSeq.current;
    clearWaitTimer();
    stopAbort.current?.abort();
    const ctrl = new AbortController();
    stopAbort.current = ctrl;
    setStopping(true);
    setStopFailed(false);

    const { userId, deckId, kind, versionId, getChangedAt, files } = latest.current;
    const pending = buildPendingStop(token, active);
    if (pending) writePendingStop(userId, deckId, pending);
    const messageId = active?.messageId ?? pending?.messageId ?? null;

    try {
      const res = await fetchWithTimeout(
        `/api/pages/${deckId}/lock`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token, ...(messageId ? { messageId } : {}) }),
        },
        ctrl,
        stopTimeoutMs,
      );
      if (stopSeq.current !== myStopSeq) return;
      if (!res.ok) {
        if (active) active.deleteStarted = false;
        setStopFailed(true);
        return;
      }
      const data = (await res.json().catch(() => null)) as {
        stopped?: boolean;
        versionId?: string | null;
        changedAt?: string;
        message?: StoppedMessage | null;
        turnStatus?: TurnStatus;
      } | null;
      if (stopSeq.current !== myStopSeq) return;
      if (!data) {
        if (active) active.deleteStarted = false;
        setStopFailed(true);
        return;
      }

      const base = active
        ? { versionId: active.baseVersionId, changedAt: active.baseChangedAt }
        : pending
          ? { versionId: pending.baseVersionId, changedAt: pending.baseChangedAt }
          : { versionId, changedAt: getChangedAt() };

      latest.current.setLock({ state: "free", versionId: data.versionId ?? versionId });

      const changed = versionChanged(kind, data, base);
      const alreadyKeptOnServer = data.turnStatus === "saved" || data.turnStatus === "failed" || (data.turnStatus === undefined && changed);

      if (data.stopped) {
        writePendingStop(userId, deckId, null);
        if (active) {
          latest.current.chatAbort.current?.abort();
          applyStopped(active);
        } else {
          latest.current.setMessages((ms) => (ms.length && ms.at(-1)?.role === "user" ? ms.slice(0, -1) : ms));
          if (data.message) {
            latest.current.restoreText(data.message.content);
            latest.current.restoreAttachments(resolveRestoredFiles(data.message, files));
          } else if (pending) {
            latest.current.restoreText(pending.text);
            latest.current.restoreAttachments(pending.files);
          }
          setStoppedNotice(true);
          latest.current.onStopped?.();
        }
      } else if (alreadyKeptOnServer) {
        writePendingStop(userId, deckId, null);
        if (active) {
          active.stopped = true;
          latest.current.chatAbort.current?.abort();
          clearActiveTurn(active);
        }
        setStoppedNotice(false);
        setStopFailed(false);
        if (changed) latest.current.onNewVersion(data.versionId ?? null);
        latest.current.refresh();
      } else if (!active?.restored) {
        // Server confirmed turnStatus === "stopped" (or lock is already free with unchanged version after a lost DELETE response).
        writePendingStop(userId, deckId, null);
        if (active) {
          latest.current.chatAbort.current?.abort();
          applyStopped(active);
        } else {
          const stashed = pending ?? readPendingStop(userId, deckId);
          latest.current.setMessages((ms) => (ms.length && ms.at(-1)?.role === "user" ? ms.slice(0, -1) : ms));
          if (stashed) {
            latest.current.restoreText(stashed.text);
            latest.current.restoreAttachments(stashed.files);
          }
          setStoppedNotice(true);
          latest.current.onStopped?.();
          latest.current.refresh();
        }
      }
    } catch {
      if (stopSeq.current !== myStopSeq) return;
      if (active) active.deleteStarted = false;
      setStopFailed(true);
    } finally {
      if (stopSeq.current === myStopSeq) {
        stopAbort.current = null;
        setStopping(false);
      }
    }
  }

  async function probeLockAfterChatLost(entry: ActiveStopTurn) {
    if (entry.token) {
      await sendDeleteWithToken(entry.token, entry);
      return;
    }
    const myStopSeq = ++stopSeq.current;
    clearWaitTimer();
    stopAbort.current?.abort();
    const ctrl = new AbortController();
    stopAbort.current = ctrl;
    setStopping(true);
    setStopFailed(false);

    const { deckId, kind } = latest.current;
    try {
      const lockRes = await fetchWithTimeout(`/api/pages/${deckId}/lock`, { cache: "no-store" }, ctrl, stopTimeoutMs);
      if (stopSeq.current !== myStopSeq) return;
      if (!lockRes.ok) {
        setStopFailed(true);
        return;
      }
      const view = (await lockRes.json().catch(() => null)) as LockView | null;
      if (stopSeq.current !== myStopSeq) return;
      if (!view) {
        setStopFailed(true);
        return;
      }
      if (view.state === "mine" && view.token) {
        entry.token = view.token;
        if (view.messageId) entry.messageId = view.messageId;
        await sendDeleteWithToken(view.token, entry);
        return;
      }
      if (view.state === "free") {
        latest.current.setLock({ state: "free", versionId: view.versionId });
        if (versionChanged(kind, view, { versionId: entry.baseVersionId, changedAt: entry.baseChangedAt })) {
          entry.stopped = true;
          clearActiveTurn(entry);
          setStoppedNotice(false);
          setStopFailed(false);
          latest.current.onNewVersion(view.versionId);
          latest.current.refresh();
        } else {
          // Chat connection dropped and lock is free with unchanged version: we cannot prove it never started,
          // so never claim "已停止". Restore prompt & attachments so nothing is lost, clear turn so composer is usable.
          entry.stopped = true;
          entry.restored = true;
          clearActiveTurn(entry);
          latest.current.setTurnErrorNull();
          latest.current.setMessages(entry.before);
          latest.current.restoreText(entry.message);
          latest.current.restoreAttachments(entry.attachments);
          setStoppedNotice(false);
          setStopFailed(true);
        }
        return;
      }
      latest.current.setLock(view);
      entry.stopped = true;
      clearActiveTurn(entry);
      setStopFailed(true);
    } catch {
      if (stopSeq.current !== myStopSeq) return;
      setStopFailed(true);
    } finally {
      if (stopSeq.current === myStopSeq) {
        stopAbort.current = null;
        setStopping(false);
      }
    }
  }

  async function stopTurn() {
    const { canEdit, lock, deckId, kind } = latest.current;
    const active = activeTurn.current;
    const canStop = canEdit && (active !== null || lock.state === "mine");
    if (!canStop || stopping) return;

    if (active?.preStart) {
      applyStopped(active);
      return;
    }
    if (active?.chatEnded) {
      await probeLockAfterChatLost(active);
      return;
    }

    setStopFailed(false);
    const token = active?.token ?? (lock.state === "mine" ? lock.token ?? null : null);
    if (token) {
      await sendDeleteWithToken(token, active);
      return;
    }

    // POST /chat is in flight and SSE `turn` token has not arrived yet:
    // mark stopRequested and keep POST /chat open so we never create a leak window.
    if (active) active.stopRequested = true;
    const myStopSeq = ++stopSeq.current;
    clearWaitTimer();
    stopAbort.current?.abort();
    const ctrl = new AbortController();
    stopAbort.current = ctrl;
    setStopping(true);

    let keepWaitingForTurn = false;
    try {
      const lockRes = await fetchWithTimeout(`/api/pages/${deckId}/lock`, { cache: "no-store" }, ctrl, stopTimeoutMs);
      if (stopSeq.current !== myStopSeq) return;
      if (!lockRes.ok) {
        setStopFailed(true);
        return;
      }
      const view = (await lockRes.json().catch(() => null)) as LockView | null;
      if (stopSeq.current !== myStopSeq) return;
      if (!view) {
        setStopFailed(true);
        return;
      }
      if (view.state === "mine" && view.token) {
        if (active) {
          active.token = view.token;
          if (view.messageId) active.messageId = view.messageId;
        }
        await sendDeleteWithToken(view.token, active);
        return;
      }
      if (view.state === "free") {
        const base = active
          ? { versionId: active.baseVersionId, changedAt: active.baseChangedAt }
          : { versionId: latest.current.versionId, changedAt: latest.current.getChangedAt() };
        if (versionChanged(kind, view, base)) {
          latest.current.setLock({ state: "free", versionId: view.versionId });
          if (active) {
            active.stopped = true;
            latest.current.chatAbort.current?.abort();
            clearActiveTurn(active);
          }
          setStoppedNotice(false);
          latest.current.onNewVersion(view.versionId);
          latest.current.refresh();
          return;
        }
        if (active) {
          // Lock is still free while POST /chat is in flight: do NOT abort POST /chat and do NOT claim "已停止".
          // Stay in stopping state until SSE `turn` arrives (which triggers DELETE /lock) or 10s timeout fires.
          keepWaitingForTurn = true;
          stopAbort.current = null;
          waitTurnTimer.current = setTimeout(() => {
            if (stopSeq.current !== myStopSeq) return;
            waitTurnTimer.current = null;
            setStopFailed(true);
            setStopping(false);
          }, stopTimeoutMs);
          return;
        }
        latest.current.setLock({ state: "free", versionId: view.versionId });
        return;
      }
      latest.current.setLock(view);
      setStopFailed(true);
    } catch {
      if (stopSeq.current !== myStopSeq) return;
      setStopFailed(true);
    } finally {
      if (stopSeq.current === myStopSeq && !keepWaitingForTurn) {
        stopAbort.current = null;
        setStopping(false);
      }
    }
  }

  function beginTurn(init: { message: string; attachments: { id: string; name: string }[]; before: StudioMessage[]; preStart?: boolean }): ActiveStopTurn {
    cancelPendingStop();
    setStoppedNotice(false);
    setStopFailed(false);
    writePendingStop(latest.current.userId, latest.current.deckId, null);
    const seq = ++turnSeq.current;
    const entry: ActiveStopTurn = {
      seq,
      message: init.message,
      attachments: init.attachments,
      before: init.before,
      token: null,
      messageId: null,
      baseVersionId: latest.current.versionId,
      baseChangedAt: latest.current.getChangedAt(),
      preStart: Boolean(init.preStart),
      stopRequested: false,
      deleteStarted: false,
      chatEnded: false,
      stopped: false,
      restored: false,
    };
    activeTurn.current = entry;
    return entry;
  }

  function markStarted(entry: ActiveStopTurn) {
    entry.preStart = false;
    // Capture version/changedAt after any pre-turn draft.saved() flush so manual edits aren't mistaken for an AI save.
    entry.baseVersionId = latest.current.versionId;
    entry.baseChangedAt = latest.current.getChangedAt();
  }

  function onTurnToken(entry: ActiveStopTurn, token: string, messageId?: string) {
    entry.token = token;
    if (messageId) entry.messageId = messageId;
    if (entry.stopRequested && !entry.deleteStarted && !entry.stopped && activeTurn.current?.seq === entry.seq) {
      void sendDeleteWithToken(token, entry);
    }
  }

  function onServerStopped(entry: ActiveStopTurn) {
    cancelPendingStop();
    writePendingStop(latest.current.userId, latest.current.deckId, null);
    applyStopped(entry);
  }

  function onTurnTerminal() {
    if (activeTurn.current) activeTurn.current.stopRequested = false;
    cancelPendingStop();
    writePendingStop(latest.current.userId, latest.current.deckId, null);
  }

  function onChatRejected(entry: ActiveStopTurn): boolean {
    if (!entry.stopRequested) return false;
    cancelPendingStop();
    writePendingStop(latest.current.userId, latest.current.deckId, null);
    applyStopped(entry);
    return true;
  }

  function onChatConnectionLost(entry: ActiveStopTurn): boolean {
    if (!entry.stopRequested || entry.stopped || activeTurn.current?.seq !== entry.seq) return false;
    entry.chatEnded = true;
    void probeLockAfterChatLost(entry);
    return true;
  }

  function finishTurn(entry: ActiveStopTurn) {
    if (activeTurn.current?.seq === entry.seq && !entry.chatEnded) {
      activeTurn.current = null;
      latest.current.setTurnNull();
      latest.current.chatAbort.current = null;
    }
  }

  function isActive(entry: ActiveStopTurn): boolean {
    return !entry.stopped && activeTurn.current?.seq === entry.seq;
  }

  return {
    stopping,
    stoppedNotice,
    stopFailed,
    stopTurn,
    beginTurn,
    markStarted,
    onTurnToken,
    onServerStopped,
    onTurnTerminal,
    onChatRejected,
    onChatConnectionLost,
    finishTurn,
    isActive,
  };
}
