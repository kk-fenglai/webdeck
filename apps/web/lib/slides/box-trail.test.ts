import { test } from "node:test";
import assert from "node:assert/strict";
import { follow, stepBox, type Trail } from "./box-trail";

/**
 * A text box in a browser, and the studio around it. The browser has an undo of its own; WebKit empties it whenever the
 * preview loads (`load`). `undo` and `redo` are the keys: the browser first, then the trail, as slides-studio.tsx does it.
 */
class Box {
  readonly box = {};
  text: string;
  trail: Trail | null = null;
  now = 0;
  /** How often the trail was used in place of the browser. */
  stood = 0;
  private back: string[] = [];
  private forth: string[] = [];
  constructor(text: string) { this.text = text; }
  private changed(text: string, inputType: string) {
    const before = this.text;
    this.text = text;
    this.trail = follow(this.trail, { box: this.box, index: 0, before, was: `deck ${before}`, text, markdown: `deck ${text}`, inputType, at: this.now, more: { undo: this.back.length > 0, redo: this.forth.length > 0 } });
  }
  type(text: string, inputType = "insertText") { this.back.push(this.text); this.forth = []; this.changed(text, inputType); }
  paste(text: string) { this.type(text, "insertFromPaste"); }
  wait(ms = 2000) { this.now += ms; }
  load() { this.back = []; this.forth = []; }
  private key(way: "undo" | "redo") {
    const [from, to] = way === "undo" ? [this.back, this.forth] : [this.forth, this.back];
    const at = { box: this.box, index: 0, text: this.text, markdown: `deck ${this.text}` };
    if (!this.trail?.ours && from.length) { to.push(this.text); this.changed(from.pop()!, way === "undo" ? "historyUndo" : "historyRedo"); return; }
    const step = stepBox(this.trail, at, way);
    if (!step) return;
    this.stood++;
    this.text = step.text;
    this.trail = { ...step.trail, markdown: `deck ${step.text}` };
  }
  undo() { this.key("undo"); return this.text; }
  redo() { this.key("redo"); return this.text; }
}

test("a paste the browser can no longer undo is undone and redone, whole", () => {
  const b = new Box("old");
  b.paste("new"); b.load();
  assert.equal(b.undo(), "old");
  b.load();
  assert.equal(b.undo(), "old", "and there it ends");
  assert.equal(b.redo(), "new");
  assert.equal(b.redo(), "new");
});

test("a paste right after typing is a step of its own", () => {
  const b = new Box("");
  b.type("a"); b.type("ab"); b.paste("ab pasted"); b.type("ab pasted!"); b.load();
  assert.deepEqual([b.undo(), b.undo(), b.undo(), b.undo()], ["ab pasted", "ab", "", ""]);
  assert.deepEqual([b.redo(), b.redo(), b.redo(), b.redo()], ["ab", "ab pasted", "ab pasted!", "ab pasted!"]);
});

test("words typed without a stop are one step, and after a stop another", () => {
  const b = new Box("");
  b.type("a"); b.type("ab"); b.load(); b.wait(); b.type("abc"); b.load();
  assert.deepEqual([b.undo(), b.undo(), b.undo()], ["ab", "", ""]);
});

test("a step the browser took back itself is not taken for a change: the next undo goes on from there", () => {
  const b = new Box("one");
  b.type("two"); b.wait(); b.load(); b.type("three"); b.wait();
  assert.equal(b.undo(), "two");
  assert.equal(b.stood, 0, "the browser did that");
  b.load();
  assert.equal(b.undo(), "one");
  assert.equal(b.undo(), "one", "never forward to three");
  assert.deepEqual([b.redo(), b.redo(), b.redo()], ["two", "three", "three"]);
});

test("the browser's redo is followed too", () => {
  const b = new Box("one");
  b.paste("two"); b.undo(); b.redo(); b.load();
  assert.deepEqual([b.text, b.undo(), b.undo()], ["two", "one", "one"]);
});

test("what was undone is gone once something else is typed", () => {
  const b = new Box("old");
  b.paste("new"); b.load(); b.undo(); b.load(); b.wait(); b.type("other"); b.load();
  assert.equal(b.redo(), "other");
  assert.deepEqual([b.undo(), b.undo()], ["old", "old"]);
});

test("a browser that keeps its undo is never stood in for", () => {
  const b = new Box("");
  for (const text of ["a", "ab", "a", "", "a", "ab"]) { b.type(text); b.wait(700); }
  for (let i = 0; i < 9; i++) b.undo();
  assert.equal(b.text, "");
  for (let i = 0; i < 9; i++) b.redo();
  assert.equal(b.text, "ab");
  b.undo(); b.undo(); b.type("x"); b.redo();
  for (let i = 0; i < 9; i++) b.undo();
  assert.deepEqual([b.text, b.stood], ["", 0]);
});

test("a change from elsewhere, another slide or a new box leaves nothing to stand in for", () => {
  const b = new Box("old");
  b.paste("new"); b.load();
  const at = { box: b.box, index: 0, text: "new", markdown: "deck new" };
  assert.ok(stepBox(b.trail, at, "undo"));
  assert.equal(stepBox(null, at, "undo"), null);
  assert.equal(stepBox(b.trail, { ...at, markdown: "deck new, by someone else" }, "undo"), null);
  assert.equal(stepBox(b.trail, { ...at, index: 1 }, "undo"), null);
  assert.equal(stepBox(b.trail, { ...at, box: {} }, "undo"), null);
  assert.equal(stepBox(b.trail, { ...at, text: "new, as it was saved" }, "undo"), null);
});

test("an undo of the browser to a text from before the last change elsewhere starts afresh there", () => {
  const b = new Box("old");
  b.paste("new");
  b.trail = null;
  b.undo(); b.load();
  assert.deepEqual([b.text, b.undo(), b.redo()], ["old", "old", "old"]);
});

test("whenever the preview loads, undo only ever goes back, reaches the first text, and redo the last", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 3000; round++) {
    const b = new Box("0"), made = ["0"];
    let n = 0;
    for (let i = 0; i < 12; i++) {
      const what = random(6);
      if (what < 2) { made.length = made.indexOf(b.text) + 1; b[random(2) ? "type" : "paste"](String(++n)); made.push(b.text); }
      else if (what === 2) b.load();
      else if (what === 3) b.wait(random(3000));
      else {
        const was = made.indexOf(b.text), is = made.indexOf(what === 4 ? b.undo() : b.redo());
        assert.ok(what === 4 ? is < was || (is === 0 && was === 0) : is > was || (is === was && is === made.length - 1), `round ${round}: ${what === 4 ? "undo" : "redo"} from ${was} to ${is} of ${made.length}`);
      }
    }
    for (let i = 0; i < 20; i++) { if (random(2)) b.load(); b.undo(); }
    assert.equal(b.text, "0", `round ${round}`);
    for (let i = 0; i < 20; i++) { if (random(2)) b.load(); b.redo(); }
    assert.equal(b.text, made.at(-1), `round ${round}`);
  }
});

test("a long visit keeps every step, and not every letter", () => {
  const b = new Box("");
  for (let step = 0; step < 30; step++) { for (let i = 0; i < 100; i++) { b.now += 50; b.type(`${b.text}x`); } b.load(); b.wait(); }
  assert.ok(b.trail!.texts.length < 1000, String(b.trail!.texts.length));
  const seen: number[] = [];
  for (let i = 0; i < 31; i++) seen.push(b.undo().length);
  assert.deepEqual(seen, [...Array.from({ length: 30 }, (_, i) => 2900 - i * 100), 0]);
});
