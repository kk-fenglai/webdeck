import test from "node:test";
import assert from "node:assert/strict";
import { createDrawerBack } from "./drawer-back";

function fakeHistory(asyncBack = false) {
  const stack: unknown[] = [{ page: "home" }, { page: "studio" }];
  let idx = 1;
  const listeners = new Set<() => void>();
  const pending: (() => void)[] = [];
  const win = {
    history: {
      get state() { return stack[idx]; },
      pushState(state: unknown) { stack.splice(idx + 1, stack.length, state); idx++; },
      replaceState(state: unknown) { stack[idx] = state; },
      back() {
        const run = () => {
          if (idx <= 0) return;
          idx--;
          for (const fn of listeners) fn();
        };
        if (asyncBack) pending.push(run);
        else run();
      },
    },
    addEventListener(type: string, fn: () => void) { if (type === "popstate") listeners.add(fn); },
    removeEventListener(type: string, fn: () => void) { if (type === "popstate") listeners.delete(fn); },
  };
  const flush = () => { while (pending.length) pending.shift()!(); };
  return { win, current: () => stack[idx], depth: () => idx, flush };
}

test("browser back closes an open mobile drawer without leaving the studio page", () => {
  const h = fakeHistory();
  let closed = 0;
  const ctrl = createDrawerBack(h.win, () => { closed++; });
  ctrl.onOpen();
  assert.equal(h.depth(), 2);
  h.win.history.back();
  assert.equal(closed, 1);
  assert.deepEqual(h.current(), { page: "studio" });
  // A second back now leaves the studio for home
  h.win.history.back();
  assert.equal(closed, 1);
  assert.deepEqual(h.current(), { page: "home" });
});

test("closing the drawer manually pops its history entry so a later back leaves the studio in one press", () => {
  const h = fakeHistory();
  let closed = 0;
  const ctrl = createDrawerBack(h.win, () => { closed++; });
  ctrl.onOpen();
  assert.equal(h.depth(), 2);
  ctrl.onClose();
  assert.equal(closed, 0, "manual close does not double-invoke onBackClose");
  assert.deepEqual(h.current(), { page: "studio" });
  h.win.history.back();
  assert.deepEqual(h.current(), { page: "home" });
});

test("unmounting while open detaches listener without calling history.back()", () => {
  const h = fakeHistory();
  let closed = 0;
  const ctrl = createDrawerBack(h.win, () => { closed++; });
  ctrl.onOpen();
  ctrl.dispose();
  assert.equal(h.depth(), 2, "dispose does not trigger extra navigation");
  h.win.history.back();
  assert.equal(closed, 0);
});

test("gracefully no-ops when window.history.pushState is unavailable", () => {
  const minimal = { history: {}, addEventListener() {}, removeEventListener() {} } as never;
  const ctrl = createDrawerBack(minimal, () => {});
  assert.doesNotThrow(() => { ctrl.onOpen(); ctrl.onClose(); ctrl.dispose(); });
});

test("reloading while drawer is open cleans up stale history entry so Back leaves studio in one press (including StrictMode double-mount)", () => {
  const h = fakeHistory(true);
  let closed = 0;
  // Open drawer before reload: history is now [home, studio, { studio, wdDrawer: true }]
  const beforeReload = createDrawerBack(h.win, () => { closed++; });
  beforeReload.onOpen();
  assert.equal(h.depth(), 2);
  beforeReload.dispose();

  // Simulate page reload + React StrictMode mount -> unmount -> mount while async history.back() is in flight
  const m1 = createDrawerBack(h.win, () => { closed++; });
  m1.dispose();
  const m2 = createDrawerBack(h.win, () => { closed++; });
  h.flush();

  assert.equal(closed, 0, "stale cleanup must not invoke onBackClose");
  assert.deepEqual(h.current(), { page: "studio" }, "stale wdDrawer entry is popped back to studio");
  assert.equal(h.depth(), 1);

  // One press of browser Back now goes straight to home
  h.win.history.back();
  h.flush();
  assert.deepEqual(h.current(), { page: "home" });
  m2.dispose();
});
