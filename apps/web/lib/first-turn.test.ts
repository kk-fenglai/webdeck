import test from "node:test";
import assert from "node:assert/strict";
import { saveFirstTurn, takeFirstTurn } from "./first-turn";

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("round trip and single use", () => {
  const s = memoryStorage();
  saveFirstTurn(s, "d1", { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }] });
  assert.deepEqual(takeFirstTurn(s, "d1"), { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }] });
  assert.equal(takeFirstTurn(s, "d1"), null);
});
test("bad JSON is dropped", () => { const s = memoryStorage({ "webdeck:first:d1": "{" }); assert.equal(takeFirstTurn(s, "d1"), null); assert.equal(s.getItem("webdeck:first:d1"), null); });
test("empty message is dropped", () => { const s = memoryStorage(); saveFirstTurn(s, "d1", { message: "  ", attachments: [] }); assert.equal(takeFirstTurn(s, "d1"), null); });
