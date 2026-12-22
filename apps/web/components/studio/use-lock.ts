"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { T } from "@/lib/i18n/core";
import type { LockView } from "@/lib/pages/lock";

/**
 * Lock polling runs only while the page is held, and never while the tab is hidden or this studio's own turn runs. A free
 * page is not polled, so an open tab does not keep the database awake: the lock is read again when the tab comes back
 * into view or focus, and a turn that races someone else's gets a 409 from the chat route.
 */
const HELD_POLL_MS = 5_000;

/** Whether an AI turn holds the page: someone else's, or this person's from another window or from before a reload. */
export function useLock(o: { deckId: string; initial: LockView; ownTurn: boolean; onRead: (next: LockView, before: LockView) => void }) {
  const { deckId, ownTurn } = o;
  const [lock, setLock] = useState(o.initial);
  const latest = useRef({ lock, onRead: o.onRead });
  useEffect(() => { latest.current = { lock, onRead: o.onRead }; });
  const refreshLock = useCallback(async () => {
    const res = await fetch(`/api/pages/${deckId}/lock`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return;
    const next = (await res.json()) as LockView;
    const { lock: before, onRead } = latest.current;
    setLock(next);
    onRead(next, before);
  }, [deckId]);

  useEffect(() => {
    if (ownTurn) return;
    const poll = () => { if (!document.hidden) void refreshLock(); };
    const timer = lock.state === "free" ? undefined : setInterval(poll, HELD_POLL_MS);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("focus", poll);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", poll); window.removeEventListener("focus", poll); };
  }, [ownTurn, lock.state, refreshLock]);

  return { lock, setLock, refreshLock };
}

/** Who the page is being written for, for someone waiting; null when it is free. */
export const heldText = (t: T, lock: LockView): string | null =>
  lock.state === "free" ? null
    : lock.state === "mine" ? t("AI 正在写")
    : lock.name ? t("{name} 正在让 AI 修改", { name: lock.name }) : t("有人正在让 AI 修改");
