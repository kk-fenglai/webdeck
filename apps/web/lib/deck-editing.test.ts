// Undo asked for in the browser's own menu while a text of the preview is edited. The frame is a stand-in: only its events are played.
import test from "node:test";
import assert from "node:assert/strict";
import { attachEditing } from "../components/deck-editing";

type Handler = (e: object) => void;

/** A frame with the text "Oak" being edited in it. `has`: whether the studio has a step to undo or redo. */
function frame(has: boolean) {
  const calls: string[] = [], on = new Map<string, Handler>();
  const el = (): object => ({ appendChild: (child: object) => child, addEventListener() {}, classList: { add() {}, remove() {}, toggle() {} } });
  const words = { nodeType: 3, textContent: "Oak", nodeValue: "Oak", data: "Oak" };
  const block = { nodeType: 1, tagName: "P", dataset: { wdAt: "0:3" }, childNodes: [words], closest: () => block } as object;
  const document = { ...el(), head: el(), body: el(), createElement: el, querySelectorAll: () => [], addEventListener: (type: string, f: Handler) => void on.set(type, f) };
  const page = attachEditing({ document, addEventListener() {}, getSelection: () => null } as unknown as Window, {
    md: "Oak", enabled: () => true, busy() {}, save() {}, labels: { bold: "", link: "", apply: "" },
    emit: (md, kind) => calls.push(`${kind}: ${md}`), undo: () => { calls.push("undo"); return has; }, redo: () => { calls.push("redo"); return has; },
  });
  return { calls, page, puts: (text: string, inputType: string) => { Object.assign(words, { textContent: text, nodeValue: text, data: text }); on.get("input")!({ target: block, inputType, isComposing: false }); } };
}

test("undo and redo from the browser's menu are the studio's own step, and what the browser put in is no step", () => {
  const { calls, puts } = frame(true);
  puts("Oa", "historyUndo");
  puts("Oak!", "historyRedo");
  assert.deepEqual(calls, ["undo", "redo"]);
});

test("where the studio has no step, what the browser put in is what the slides say", () => {
  const { calls, puts } = frame(false);
  puts("Oa", "historyUndo");
  assert.deepEqual(calls, ["undo", "whole: Oa"]);
});

test("a page built before the last letter is not put over it", () => {
  const { page, puts } = frame(false);
  puts("Oak t", "insertText");
  assert.equal(page.take("Oak", "Oa", "<p>Oa</p>"), "later");
});
