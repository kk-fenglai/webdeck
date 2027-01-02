import test from "node:test";
import assert from "node:assert/strict";
import { createDrawerBack } from "./drawer-back";

function fakeHistory() {
  const stack: unknown[] = [{ page: "home" }, { page: "studio" }];
  let idx = 1;
  const listeners = new Set<() => void>();
  const win = {
    history: {
      get state() { return stack[idx]; },
      pushState(state: unknown) { stack.splice(idx + 1, stack.length, state); idx++; },
      back() {
        if (idx <= 0) return;
        idx--;
        for (const fn of listeners) fn();
      },
    },
    addEventListener(type: string, fn: () => void) { if (type === "popstate") listeners.add(fn); },
    removeEventListener(type: string, fn: () => void) { if (type === "popstate") listeners.delete(fn); },
  };
  return { win, current: () => stack[idx], depth: () => idx };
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
