export type DrawerHistoryWindow = {
  history: {
    readonly state: unknown;
    pushState(data: unknown, unused: string): void;
    replaceState?(data: unknown, unused: string): void;
    back(): void;
  };
  addEventListener(type: "popstate", listener: () => void): void;
  removeEventListener(type: "popstate", listener: () => void): void;
};

const isDrawerState = (s: unknown): s is Record<string, unknown> & { wdDrawer: true } =>
  Boolean(s && typeof s === "object" && (s as Record<string, unknown>).wdDrawer === true);

/**
 * Pushes a history entry while a mobile drawer is open so browser Back closes the drawer instead of leaving the studio.
 * Closing manually pops that entry without re-invoking `onBackClose`; `dispose()` detaches cleanly without navigating.
 * If the page reloads while a drawer entry is on top of history, mount pops that stale entry once so Back still takes one press.
 */
export function createDrawerBack(win: DrawerHistoryWindow | null | undefined, onBackClose: () => void) {
  if (!win || typeof win.addEventListener !== "function" || typeof win.removeEventListener !== "function"
    || !win.history || typeof win.history.pushState !== "function" || typeof win.history.back !== "function") {
    return { onOpen() {}, onClose() {}, dispose() {} };
  }
  let active = false;
  let pendingPops = 0;
  const onPop = () => {
    if (pendingPops > 0) { pendingPops--; return; }
    if (!active) return;
    active = false;
    onBackClose();
  };
  win.addEventListener("popstate", onPop);
  if (isDrawerState(win.history.state)) {
    if (typeof win.history.replaceState === "function") {
      const rest: Record<string, unknown> = { ...win.history.state };
      delete rest.wdDrawer;
      win.history.replaceState(rest, "");
    }
    pendingPops++;
    win.history.back();
  }
  return {
    onOpen() {
      if (active) return;
      active = true;
      const prev = win.history.state && typeof win.history.state === "object" ? win.history.state : {};
      win.history.pushState({ ...prev, wdDrawer: true }, "");
    },
    onClose() {
      if (!active) return;
      active = false;
      pendingPops++;
      win.history.back();
    },
    dispose() {
      active = false;
      pendingPops = 0;
      win.removeEventListener("popstate", onPop);
    },
  };
}
