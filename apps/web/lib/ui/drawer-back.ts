export type DrawerHistoryWindow = {
  history: {
    readonly state: unknown;
    pushState(data: unknown, unused: string): void;
    replaceState?(data: unknown, unused: string): void;
    back(): void;
    go?(delta?: number): void;
  };
  addEventListener(type: "popstate", listener: () => void): void;
  removeEventListener(type: "popstate", listener: () => void): void;
};

const drawerDepth = (s: unknown): number => {
  if (!s || typeof s !== "object") return 0;
  const v = (s as Record<string, unknown>).wdDrawer;
  if (v === true) return 1;
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0;
};

/**
 * Pushes a history entry while a mobile drawer is open so browser Back closes the drawer instead of leaving the studio.
 * Closing manually pops that entry without re-invoking `onBackClose`; `dispose()` detaches cleanly without navigating.
 * If the page reloads (or is revisited via Back) while a drawer entry is on top of history, mount records its depth
 * without calling `history.back()` (avoiding post-load iframe joint-session-history corruption). Reopening pushes a
 * fresh post-reload entry so closing the drawer stays on the current document, and pressing Back while closed jumps
 * past all stale studio entries in one press.
 */
export function createDrawerBack(win: DrawerHistoryWindow | null | undefined, onBackClose: () => void) {
  if (!win || typeof win.addEventListener !== "function" || typeof win.removeEventListener !== "function"
    || !win.history || typeof win.history.pushState !== "function" || typeof win.history.back !== "function") {
    return { onOpen() {}, onClose() {}, dispose() {} };
  }
  let active = false;
  let staleDepth = drawerDepth(win.history.state);
  let pendingPops = 0;
  const onPop = () => {
    if (pendingPops > 0) { pendingPops--; return; }
    if (active) {
      active = false;
      onBackClose();
      return;
    }
    if (staleDepth > 0) {
      const skip = staleDepth;
      if (typeof win.history.go === "function") {
        staleDepth = 0;
        win.history.go(-skip);
      } else {
        staleDepth--;
        win.history.back();
      }
    }
  };
  win.addEventListener("popstate", onPop);
  return {
    onOpen() {
      if (active) return;
      active = true;
      const prev = win.history.state && typeof win.history.state === "object" ? win.history.state : {};
      win.history.pushState({ ...prev, wdDrawer: staleDepth + 1 }, "");
    },
    onClose() {
      if (!active) return;
      active = false;
      pendingPops++;
      win.history.back();
    },
    dispose() {
      active = false;
      staleDepth = 0;
      pendingPops = 0;
      win.removeEventListener("popstate", onPop);
    },
  };
}
