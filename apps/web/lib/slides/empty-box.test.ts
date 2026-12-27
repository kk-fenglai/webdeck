// The text panel's box over slides nobody has written yet, and over a slide with nothing on it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boxNow, boxText, caretSlide, endComposing, onBlankSlide, roomForSlide, startComposing, typeText, type Typed } from "./text-box";
import { reportSlides } from "./turn";

type State = { markdown: string; typed: Typed | null; target: number };
/** Types `added` at the end of the box, one letter at a time, as the studio does. */
function type(s: State, added: string): State {
  for (const letter of added) {
    const text = boxText(s.typed, reportSlides(s.markdown), s.target) + letter;
    const next = typeText(s.markdown, s.typed, s.target, text);
    s = { ...next, target: caretSlide(next.typed, text.length) };
    assert.equal(boxText(s.typed, reportSlides(s.markdown), s.target), text, "the box keeps every letter");
  }
  return s;
}
const box = (s: State) => boxText(s.typed, reportSlides(s.markdown), s.target);
const EMPTY: State = { markdown: "", typed: null, target: 0 };

test("slides nobody has written yet have an empty box, and its first letter makes the first slide", () => {
  assert.equal(box(EMPTY), "");
  assert.deepEqual(boxNow(null, [], 0), { index: 0, text: "", pages: [] });
  assert.equal(type(EMPTY, "你").markdown, "你\n");
  const s = type(EMPTY, "\n你好\n\n---\n\n# 二");
  assert.deepEqual([reportSlides(s.markdown), s.target], [["你好", "# 二"], 1]);
  assert.equal(type(EMPTY, " \n").markdown, "", "a blank line is no slide");
  assert.equal(box({ ...type(EMPTY, " \n"), markdown: "# 同事的\n" }), "# 同事的", "somebody else began meanwhile");
});

test("an input method composes the first words, and they stay beside what somebody else wrote meanwhile", () => {
  const composing = { ...startComposing(null, [], 0), text: "ni'hao" };
  assert.equal(boxText(composing, [], 0), "ni'hao");
  assert.equal(endComposing("", composing, 0, "你好").markdown, "你好\n");
  const late = endComposing("# 甲\n\n---\n\n# 乙\n", composing, 0, "你好");
  assert.deepEqual(reportSlides(late.markdown), ["# 甲", "# 乙", "你好"]);
  assert.equal(caretSlide(late.typed, 2), 2);
  assert.equal(boxText(late.typed, reportSlides(late.markdown), 2), "你好");
  assert.equal(endComposing("# 甲\n", composing, 0, "").markdown, "# 甲\n", "given up");
});

test("a blank slide is one with nothing on it on either side of the caret", () => {
  for (const [text, caret] of [["", 0], [" \n", 1], ["甲\n\n---\n\n", 8], ["甲\n\n---\n\n\n\n---\n\n乙", 8], ["\n\n---\n\n乙", 0]] as const) assert.ok(onBlankSlide(text, caret), JSON.stringify([text, caret]));
  for (const [text, caret] of [["甲", 0], ["甲", 1], ["甲\n", 2], ["甲\n\n---\n\n乙", 8], ["甲\n\n---\n\n乙", 1], ["甲\n---- ", 7]] as const) assert.ok(!onBlankSlide(text, caret), JSON.stringify([text, caret]));
});

test("room for one more slide is made where the caret is, or at the end, and only once", () => {
  assert.deepEqual(roomForSlide("甲\n", null), { text: "甲\n\n---\n\n", caret: 8 });
  assert.deepEqual(roomForSlide("甲\n乙", 1), { text: "甲\n\n---\n\n乙", caret: 8 });
  assert.deepEqual(roomForSlide("甲\n乙", 0), { text: "甲\n乙\n\n---\n\n", caret: 10 }, "nothing stands before the caret");
  for (const text of ["", "甲\n\n---\n\n"]) assert.deepEqual(roomForSlide(text, null), { text, caret: text.length }, "there is room already");
});
