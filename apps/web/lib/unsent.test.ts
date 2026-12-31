import { test } from "node:test";
import assert from "node:assert/strict";
import { dropTabKeys, keepTabUnsent, keepUnsent, readTabUnsent, readUnsent, readUnsentText, readUnsentWords } from "./unsent";

function tab() {
  const items = new Map<string, string>();
  return {
    items,
    store: {
      get length() { return items.size; },
      key: (i: number) => [...items.keys()][i] ?? null,
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    },
  };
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

test("words of a page keep the mark of the page they were typed on; nonsense in their place counts for nothing", () => {
  const words = { version: "v1", run: 3, siblings: [3], was: "10%", text: "25%", why: "text.left", before: "ab" };
  const [kept] = readUnsentWords(JSON.parse(JSON.stringify([words])))!;
  assert.deepEqual([kept.version, kept.before], ["v1", "ab"]);
  const [older] = readUnsentWords([{ ...words, version: 1, before: 5, makes: "cd", reads: "2.x.y" }])!;
  assert.deepEqual([older.version, older.before, "makes" in older, "reads" in older, older.text], [null, undefined, false, false, "25%"]);
  const [withProof] = readUnsentWords([{ ...words, shape: "sh", raw: "rw", group: "gr", unique: true }])!;
  assert.deepEqual([withProof.shape, withProof.raw, withProof.group, withProof.unique], ["sh", "rw", "gr", true]);
});

test("per-tab unsent entries stay isolated across tabs, users and decks, and report full storage", () => {
  const { store } = tab();
  const a = [{ version: "v1", run: 0, siblings: [0], was: "A", text: "A1", why: { code: "text.offline", message: "off" } }];
  const b = [{ version: "v1", run: 1, siblings: [1], was: "B", text: "B1", why: { code: "text.offline", message: "off" } }];
  assert.equal(keepTabUnsent(() => store, "u1", "d1", "page-text", "tab-a", a), true);
  assert.equal(keepTabUnsent(() => store, "u1", "d1", "page-text", "tab-b", b), true);
  assert.equal(keepTabUnsent(() => store, "u2", "d1", "page-text", "tab-c", b), true);
  const read = readTabUnsent(() => store, "u1", "d1", "page-text", readUnsentWords);
  assert.equal(read.keys.length, 2);
  assert.deepEqual(read.entries.flat().map((u) => u.text).sort(), ["A1", "B1"]);
  assert.equal(readTabUnsent(() => store, "u1", "d2", "page-text", readUnsentWords).entries.length, 0);
  dropTabKeys(() => store, [read.keys[0]]);
  assert.equal(readTabUnsent(() => store, "u1", "d1", "page-text", readUnsentWords).keys.length, 1);
  const full = { ...store, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } };
  assert.equal(keepTabUnsent(() => full, "u1", "d1", "page-text", "tab-x", a), false);
});

