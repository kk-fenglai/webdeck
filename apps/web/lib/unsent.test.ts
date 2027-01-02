import { test } from "node:test";
import assert from "node:assert/strict";
import { dropUnsentEntry, keepUnsent, keepUnsentEntry, readUnsent, readUnsentEntries, readUnsentText, readUnsentWord, readUnsentWords } from "./unsent";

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
  const [older] = readUnsentWords([{ ...words, version: 1, before: 5, makes: "cd", reads: "2.x.y", shape: "sh", raw: "rw", group: "gr", unique: true }])!;
  assert.deepEqual([older.version, older.before, "makes" in older, "reads" in older, "shape" in older, "raw" in older, "group" in older, "unique" in older, older.text], [null, undefined, false, false, false, false, false, false, "25%"]);
});

test("per-entry unsent drafts are isolated by user and deck, deduplicated by id, never deleted on read, and report full storage", () => {
  const { store } = tab();
  const a = { id: "e-a", version: "v1", run: 0, siblings: [0], was: "A", text: "A1", why: { code: "text.offline", message: "off" } };
  const b = { id: "e-b", version: "v1", run: 1, siblings: [1], was: "B", text: "B1", why: { code: "text.offline", message: "off" } };
  assert.equal(keepUnsentEntry(() => store, "u1", "d1", "page-text", a.id, a), true);
  assert.equal(keepUnsentEntry(() => store, "u1", "d1", "page-text", b.id, b), true);
  assert.equal(keepUnsentEntry(() => store, "u2", "d1", "page-text", "e-c", { ...b, id: "e-c" }), true);
  // reading shows all entries for (u1, d1) and deletes nothing
  const found = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
  assert.deepEqual(found.map((u) => [u.id, u.text]).sort(), [["e-a", "A1"], ["e-b", "B1"]]);
  assert.equal(readUnsentEntries(() => store, "u1", "d2", "page-text", readUnsentWord).length, 0);
  // dropping one entry leaves the other intact
  dropUnsentEntry(() => store, "u1", "d1", "page-text", "e-b", "B1");
  assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).map((u) => u.id), ["e-a"]);
  // onlyIfPresent never resurrects a deleted entry
  assert.equal(keepUnsentEntry(() => store, "u1", "d1", "page-text", "e-b", b, true), true);
  assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).map((u) => u.id), ["e-a"]);
  // keepUnsentEntry refuses to overwrite unseen text unless expectedText matches what is stored
  assert.equal(keepUnsentEntry(() => store, "u1", "d1", "page-text", "e-a", { ...a, text: "A2" }), false);
  assert.equal(keepUnsentEntry(() => store, "u1", "d1", "page-text", "e-a", { ...a, text: "A2" }, false, "wrong"), false);
  assert.equal(keepUnsentEntry(() => store, "u1", "d1", "page-text", "e-a", { ...a, text: "A2" }, false, "A1"), true);
  // drop with mismatched ifText does not erase newer text written under the same id
  dropUnsentEntry(() => store, "u1", "d1", "page-text", "e-a", "A1");
  assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).map((u) => u.text), ["A2"]);
  // full storage returns false without deleting existing entries
  const full = { ...store, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } };
  assert.equal(keepUnsentEntry(() => full, "u1", "d1", "page-text", "e-x", a), false);
  assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).map((u) => u.text), ["A2"]);
});

test("r8 counterexamples CE-1..CE-6: per-entry drafts never lose words across background freeze, crash, duplicate tab, clock jump, or bfcache restore", () => {
  const entry = (id: string, text: string) => ({ id, version: "v1", run: 0, siblings: [0], was: "Old", text, why: { code: "text.offline", message: "off" } });

  // CE-1: Tab 1 frozen/sleeping >60s -> Tab 2 opens, writes & discards its own draft -> Tab 1's draft is untouched
  {
    const { store } = tab();
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "后台冻结重要草稿"));
    const tab2Read = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.deepEqual(tab2Read.map((u) => u.text), ["后台冻结重要草稿"]);
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e2", entry("e2", "Tab2草稿"));
    dropUnsentEntry(() => store, "u1", "d1", "page-text", "e2", "Tab2草稿");
    const tab1AfterReload = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.deepEqual(tab1AfterReload.map((u) => u.text), ["后台冻结重要草稿"]);
  }

  // CE-2: Tab 1 frozen 5 minutes -> Tab 2 opens and reads without discarding -> Tab 1 reloads and still sees its draft
  {
    const { store } = tab();
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "放后台五分钟的草稿"));
    const tab2Read = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.deepEqual(tab2Read.map((u) => u.text), ["放后台五分钟的草稿"]);
    const tab1AfterReload = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.deepEqual(tab1AfterReload.map((u) => u.text), ["放后台五分钟的草稿"]);
  }

  // CE-3: Tab 1 crashes (no pagehide) -> immediately reopened 5s later -> draft is visible immediately with no 60s wait
  {
    const { store } = tab();
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "崩溃前刚打的字"));
    const immediate = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.deepEqual(immediate.map((u) => u.text), ["崩溃前刚打的字"]);
  }

  // CE-4: Duplicate tab (no sessionStorage tab-id at all) -> duplicate writes & discards its own draft -> original draft stays intact
  {
    const { store } = tab();
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "原标签页活跃草稿"));
    const dupRead = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.deepEqual(dupRead.map((u) => u.text), ["原标签页活跃草稿"]);
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e2", entry("e2", "副本页草稿"));
    dropUnsentEntry(() => store, "u1", "d1", "page-text", "e2", "副本页草稿");
    const origAfterReload = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.deepEqual(origAfterReload.map((u) => u.text), ["原标签页活跃草稿"]);
  }

  // CE-5: Wall clock jumps forward/backward -> no lease exists, reading never drops or hides entries
  {
    const { store } = tab();
    const origNow = Date.now;
    try {
      Date.now = () => 5_000_000;
      keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "调时间前的活跃草稿"));
      Date.now = () => 5_120_000;
      assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).map((u) => u.text), ["调时间前的活跃草稿"]);
      Date.now = () => 4_000_000;
      assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).map((u) => u.text), ["调时间前的活跃草稿"]);
    } finally {
      Date.now = origNow;
    }
  }

  // CE-6: Entry discarded in Tab 2 -> Tab 1 metadata/bfcache write (onlyIfPresent) does not resurrect it; typing new text DOES keep new text
  {
    const { store } = tab();
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "已放弃的旧草稿"));
    dropUnsentEntry(() => store, "u1", "d1", "page-text", "e1", "已放弃的旧草稿");
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "已放弃的旧草稿"), true);
    assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord), []);
    keepUnsentEntry(() => store, "u1", "d1", "page-text", "e1", entry("e1", "重新打的新字"), false);
    assert.deepEqual(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).map((u) => u.text), ["重新打的新字"]);
  }
});

