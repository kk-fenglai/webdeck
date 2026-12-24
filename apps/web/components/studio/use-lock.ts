"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { T } from "@/lib/i18n/core";
import type { LockView } from "@/lib/pages/lock";

/** The lock with its start on this browser's clock; null when it is free. */
export type Lock = LockView & { startedAt: number | null };

/** Reads of one turn differ by their network time; within this much the start already shown stays, so the count never steps back. */
const SAME_TURN_MS = 5_000;

function onThisClock(view: LockView, before?: Lock): Lock {
  if (view.state === "free") return { ...view, startedAt: null };
  const startedAt = Date.now() - (view.elapsedMs ?? 0);
  const shown = before?.startedAt;
  return { ...view, startedAt: shown && Math.abs(shown - startedAt) < SAME_TURN_MS ? shown : startedAt };
}

/**
 * Lock polling runs only while the page is held, and never while the tab is hidden or this studio's own turn runs. A free
 * page is not polled, so an open tab does not keep the database awake: the lock is read again when the tab comes back
 * into view or focus, and a turn that races someone else's gets a 409 from the chat route.
 */
const HELD_POLL_MS = 5_000;

/** Whether an AI turn holds the page: someone else's, or this person's from another window or from before a reload. */
export function useLock(o: { deckId: string; initial: LockView; ownTurn: boolean; onRead: (next: Lock, before: Lock) => void }) {
  const { deckId, ownTurn } = o;
  const [lock, setState] = useState(() => onThisClock(o.initial));
  const setLock = useCallback((view: LockView) => setState((before) => onThisClock(view, before)), []);
  const latest = useRef({ lock, onRead: o.onRead, ownTurn });
  useEffect(() => { latest.current = { lock, onRead: o.onRead, ownTurn }; });
  const refreshLock = useCallback(async () => {
    const res = await fetch(`/api/pages/${deckId}/lock`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const view = (await res.json()) as LockView;
    const { lock: before, onRead, ownTurn } = latest.current;
    // this studio's own turn began meanwhile, and its events say how it goes
    if (ownTurn) return;
    const next = onThisClock(view, before);
    setState(next);
    onRead(next, before);
  }, [deckId]);

  useEffect(() => {
    if (ownTurn) return;
    const poll = () => { if (!document.hidden) void refreshLock(); };
    const timer = lock.state === "free" ? undefined : setInterval(poll, HELD_POLL_MS);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("focus", poll);
    // back to a page the browser had put aside whole
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) poll(); };
    window.addEventListener("pageshow", onShow);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", poll); window.removeEventListener("focus", poll); window.removeEventListener("pageshow", onShow); };
  }, [ownTurn, lock.state, refreshLock]);

  return { lock, setLock, refreshLock };
}

/** Who the page is being written for, for someone waiting; null when it is free. */
export const heldText = (t: T, lock: LockView): string | null =>
  lock.state === "free" ? null
    : lock.state === "mine" ? t("AI 正在写")
    : lock.name ? t("{name} 正在让 AI 修改", { name: lock.name }) : t("有人正在让 AI 修改");
