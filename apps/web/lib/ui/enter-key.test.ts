import test from "node:test";
import assert from "node:assert/strict";
import { sendsOnEnter } from "./enter-key";

const press = (o: { key?: string; shiftKey?: boolean; keyCode?: number; isComposing?: boolean } = {}) =>
  sendsOnEnter({ key: o.key ?? "Enter", shiftKey: o.shiftKey ?? false, keyCode: o.keyCode ?? 13, nativeEvent: { isComposing: o.isComposing ?? false } });

test("Enter sends", () => assert.equal(press(), true));
test("Shift+Enter and other keys stay in the text", () => {
  assert.equal(press({ shiftKey: true }), false);
  assert.equal(press({ key: "a", keyCode: 65 }), false);
});
test("Enter that picks an input-method candidate does not send", () => {
  assert.equal(press({ isComposing: true }), false);
  assert.equal(press({ keyCode: 229 }), false);
});
