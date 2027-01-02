export type DrawerHistoryWindow = {
  history: {
    readonly state: unknown;
    pushState(data: unknown, unused: string): void;
    back(): void;
  };
  addEventListener(type: "popstate", listener: () => void): void;
  removeEventListener(type: "popstate", listener: () => void): void;
};

/**
 * Pushes a history entry while a mobile drawer is open so browser Back closes the drawer instead of leaving the studio.
 * Closing manually pops that entry without re-invoking `onBackClose`; `dispose()` detaches cleanly without navigating.
 */
export function createDrawerBack(win: DrawerHistoryWindow | null | undefined, onBackClose: () => void) {
  if (!win || typeof win.addEventListener !== "function" || typeof win.removeEventListener !== "function"
    || !win.history || typeof win.history.pushState !== "function" || typeof win.history.back !== "function") {
    return { onOpen() {}, onClose() {}, dispose() {} };
  }
  let active = false;
  let ignoring = false;
  const onPop = () => {
    if (ignoring) { ignoring = false; return; }
    if (!active) return;
    active = false;
    onBackClose();
  };
  win.addEventListener("popstate", onPop);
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
      ignoring = true;
      win.history.back();
    },
    dispose() {
      active = false;
      ignoring = false;
      win.removeEventListener("popstate", onPop);
    },
  };
}
