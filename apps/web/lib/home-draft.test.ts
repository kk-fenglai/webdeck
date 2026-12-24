import test from "node:test";
import assert from "node:assert/strict";
import { clearHomeDraft, readHomeDraft, saveHomeDraft, type HomeDraft } from "./home-draft";

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    keys: () => [...m.keys()],
  };
}
const draft = (o: Partial<HomeDraft> = {}): HomeDraft => ({ text: "Alpine 500\nMOQ 1000", kind: "page", theme: null, files: ["报价.xlsx"], ...o });

test("a draft comes back as it was left, line breaks included", () => {
  const s = memoryStore();
  saveHomeDraft(s, "a", draft());
  assert.deepEqual(readHomeDraft(s, "a"), draft());
});

test("another account in the same browser does not see the draft or clear it", () => {
  const s = memoryStore();
  saveHomeDraft(s, "a", draft());
  assert.equal(readHomeDraft(s, "b"), null);
  clearHomeDraft(s, "b");
  assert.deepEqual(readHomeDraft(s, "a"), draft());
});

test("a sent draft is gone, and so is one the employee emptied", () => {
  const s = memoryStore();
  saveHomeDraft(s, "a", draft());
  clearHomeDraft(s, "a");
  assert.equal(readHomeDraft(s, "a"), null);
  saveHomeDraft(s, "a", draft());
  saveHomeDraft(s, "a", draft({ text: " \n", files: [] }));
  assert.deepEqual(s.keys(), []);
});

test("files alone are a draft, since they can be sent alone", () => {
  const s = memoryStore();
  saveHomeDraft(s, "a", draft({ text: "" }));
  assert.deepEqual(readHomeDraft(s, "a")?.files, ["报价.xlsx"]);
});

test("stored values that are not a draft are ignored, and an unknown kind or theme falls back", () => {
  const s = memoryStore();
  saveHomeDraft(s, "a", draft());
  const key = s.keys()[0];
  for (const bad of ["{", "null", "3", '{"text":5}']) {
    s.setItem(key, bad);
    assert.equal(readHomeDraft(s, "a"), null, bad);
  }
  s.setItem(key, '{"text":"x","kind":"poster","theme":"no-such-theme","files":[1,"a.pdf"]}');
  assert.deepEqual(readHomeDraft(s, "a"), { text: "x", kind: "slides", theme: null, files: ["a.pdf"] });
});
