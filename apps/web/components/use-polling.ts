"use client";
import { useEffect } from "react";

/**
 * Calls `poll` every `everyMs` and when the tab comes back into view or focus, never while it is hidden. Without `everyMs`
 * only the latter. `poll` must stay the same function between renders.
 */
export function usePolling(poll: () => void, { active, everyMs }: { active: boolean; everyMs?: number }) {
  useEffect(() => {
    if (!active) return;
    const inView = () => { if (!document.hidden) poll(); };
    const timer = everyMs === undefined ? undefined : setInterval(inView, everyMs);
    document.addEventListener("visibilitychange", inView);
    window.addEventListener("focus", inView);
    // back to a page the browser had put aside whole
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) inView(); };
    window.addEventListener("pageshow", onShow);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", inView); window.removeEventListener("focus", inView); window.removeEventListener("pageshow", onShow); };
  }, [active, everyMs, poll]);
}
