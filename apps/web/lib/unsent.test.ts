import { test } from "node:test";
import assert from "node:assert/strict";
import { keepUnsent, readUnsent, readUnsentText, readUnsentWords } from "./unsent";

function tab() {
  const items = new Map<string, string>();
  return { items, store: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) } };
}
const TEXT = { text: "# 新", base: "# 旧", mark: "m", changedAt: "2026-12-23T00:00:00.000Z", sent: ["# 半"] };
const text = (value: unknown) => (typeof value === "string" ? value : null);

test("what was typed comes back for the same person, project and purpose, and for no other", () => {
  const { store } = tab();
  assert.equal(keepUnsent(() => store, "u1", "d1", "slides-text", TEXT), true);
  assert.deepEqual(readUnsent(() => store, "u1", "d1", "slides-text", readUnsentText), TEXT);
  assert.equal(readUnsent(() => store, "u2", "d1", "slides-text", readUnsentText), null);
  assert.equal(readUnsent(() => store, "u1", "d2", "slides-text", readUnsentText), null);
  keepUnsent(() => store, "u1", "d1", "request", "改短一点");
  assert.equal(readUnsent(() => store, "u1", "d1", "request", text), "改短一点");
  keepUnsent(() => store, "u1", "d1", "slides-text", null);
  assert.equal(readUnsent(() => store, "u1", "d1", "slides-text", readUnsentText), null);
  assert.equal(readUnsent(() => store, "u1", "d1", "request", text), "改短一点");
});

test("a full tab forgets the older text rather than bring it back later", () => {
  const { store } = tab();
  keepUnsent(() => store, "u1", "d1", "slides-text", TEXT);
  const full = { ...store, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } };
  assert.equal(keepUnsent(() => full, "u1", "d1", "slides-text", { ...TEXT, text: "# 更新" }), false);
  assert.equal(readUnsent(() => store, "u1", "d1", "slides-text", readUnsentText), null);
});

test("a browser with storage switched off, and an entry nobody can read, count as nothing kept", () => {
  const off = () => { throw new DOMException("denied", "SecurityError"); };
  assert.equal(keepUnsent(off, "u1", "d1", "slides-text", TEXT), false);
  assert.equal(readUnsent(off, "u1", "d1", "slides-text", readUnsentText), null);
  const { store, items } = tab();
  keepUnsent(() => store, "u1", "d1", "slides-text", TEXT);
  for (const broken of ["{", "null", "[]", '{"text":"a"}']) {
    items.set([...items.keys()][0], broken);
    assert.equal(readUnsent(() => store, "u1", "d1", "slides-text", readUnsentText), null, broken);
  }
});

test("words of a page keep the mark of the page they were typed on and the version they were to make; nonsense in their place counts for nothing", () => {
  const words = { version: "v1", run: 3, siblings: [3], was: "10%", text: "25%", why: "text.left", before: "ab", makes: "cd" };
  const [kept] = readUnsentWords(JSON.parse(JSON.stringify([words])))!;
  assert.deepEqual([kept.version, kept.before, kept.makes], ["v1", "ab", "cd"]);
  const [older] = readUnsentWords([{ ...words, version: 1, before: 5, makes: null, reads: "2.x.y" }])!;
  assert.deepEqual([older.version, older.before, older.makes, "reads" in older, older.text], [null, undefined, undefined, false, "25%"]);
});
