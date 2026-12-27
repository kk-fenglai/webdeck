import { test } from "node:test";
import assert from "node:assert/strict";
import { boxText, caretSlide, endComposing, startComposing, typeText, type Typed } from "./text-box";
import { editOver } from "./merge-draft";
import { assembleMarkdown, reportSlides } from "./turn";

const PAGES = ["# 一", "## 二\n\n正文乙。", "## 三", "## 四"];
const DECK = `${PAGES.join("\n\n---\n\n")}\n`;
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
const leave = (s: State): State => ({ ...s, typed: null });
const box = (s: State) => boxText(s.typed, reportSlides(s.markdown), s.target);
const second: State = { markdown: DECK, typed: null, target: 1 };

test("a slide typed after --- is one new slide, and the one being typed is selected", () => {
  for (const added of ["\n---\nNew", "\n\n---\n\n## 新的一页"]) {
    const s = type(second, added);
    assert.deepEqual(reportSlides(s.markdown), [PAGES[0], PAGES[1], added.replace(/[\s-]+/, ""), PAGES[2], PAGES[3]]);
    assert.equal(s.target, 2);
    assert.equal(box(leave(s)), added.replace(/[\s-]+/, ""));
  }
  assert.deepEqual(reportSlides(type(second, "\n---\n").markdown), PAGES, "no empty slide");
  const line = type(second, "\n---- 完");
  assert.equal(reportSlides(line.markdown).length, 4, "the third dash was not the last");
  assert.equal(line.target, 1);
});

test("an open code block stays in its slide while it is typed, is closed in the slides, and closing it by hand adds none", () => {
  for (const mark of ["```", "~~~", "```js"]) {
    const fence = mark.slice(0, 3);
    let s = type(second, `\n${mark}\nabc`);
    assert.equal(reportSlides(s.markdown).length, 4);
    assert.equal(box(s), `${PAGES[1]}\n${mark}\nabc`);
    s = leave(s);
    assert.equal(box(s), `${PAGES[1]}\n${mark}\nabc\n${fence}`);
    const closed = s.markdown;
    assert.equal(leave(type(s, `\n${fence}`)).markdown, closed, "the end written once more");
    assert.equal(leave(type(second, `\n${mark}\nabc\n${fence}`)).markdown, closed, "closed by hand");
    assert.ok(reportSlides(type(s, "\n\n后文").markdown)[1].endsWith(`${fence}\n\n后文`));
  }
});

test("a --- between the marks belongs to the code once it is closed", () => {
  let s = type(second, "\n```\na\n---\nb");
  assert.equal(reportSlides(s.markdown).length, 5);
  s = type(s, "\n```");
  assert.deepEqual(reportSlides(s.markdown), [PAGES[0], `${PAGES[1]}\n\`\`\`\na\n---\nb\n\`\`\``, PAGES[2], PAGES[3]]);
});

test("what changes the slide from anywhere else is what the box shows, and typing goes on from there", () => {
  const s = type(second, "字");
  for (const [what, markdown] of Object.entries({
    "the AI": assembleMarkdown(s.markdown, ["## AI 写的"], 1),
    "undo": DECK,
    "a slide taken out": `${[PAGES[0], ...PAGES.slice(2)].join("\n\n---\n\n")}\n`,
  })) {
    const now = { ...s, markdown };
    assert.equal(box(now), reportSlides(markdown)[1], what);
    assert.equal(reportSlides(type(now, "X").markdown)[1], `${reportSlides(markdown)[1]}X`, what);
  }
  const other = { ...type(second, "字  "), markdown: assembleMarkdown(s.markdown, ["## 三乙"], 2) };
  assert.equal(box(other), `${PAGES[1]}字  `, "another slide's change leaves the box alone");
  assert.equal(box({ ...s, target: 2 }), PAGES[2]);
});

test("an emptied box changes no slide until there is text again, and a deck nobody changed is not written anew", () => {
  const empty = typeText(DECK, null, 1, "");
  assert.equal(empty.markdown, DECK);
  assert.equal(boxText(empty.typed, PAGES, 1), "");
  assert.equal(reportSlides(typeText(DECK, empty.typed, 1, "新").markdown)[1], "新");
  const old = "# 一\n---\n## 二\n\n```\n没有关上\n---\n## 三";
  const slides = reportSlides(old);
  assert.equal(slides.length, 3);
  assert.equal(typeText(old, null, 1, `${slides[1]} `).markdown, old);
});

test("a whole text pasted over a slide becomes its slides", () => {
  const next = typeText(DECK, null, 1, "## 甲\n\n---\n\n## 乙\n\n```\na\n---\nb\n```\n\n---\n\n## 丙");
  assert.deepEqual(reportSlides(next.markdown), [PAGES[0], "## 甲", "## 乙\n\n```\na\n---\nb\n```", "## 丙", PAGES[2], PAGES[3]]);
  const undone = typeText(next.markdown, next.typed, 2, PAGES[1]);
  assert.equal(undone.markdown, DECK, "the box's own undo takes all of them back");
});

test("the slides wait while an input method composes, and nothing composed is lost when the slide changes meanwhile", () => {
  const began = startComposing(null, PAGES, 1);
  const composing = { ...began, text: `${PAGES[1]}ni'hao` };
  assert.equal(boxText(composing, PAGES, 1), `${PAGES[1]}ni'hao`);
  const done = endComposing(DECK, composing, 1, `${PAGES[1]}你好`);
  assert.equal(reportSlides(done.markdown)[1], `${PAGES[1]}你好`);
  assert.equal(done.typed.composing, undefined);
  for (const [theirs, both] of [["## 二甲\n\n正文乙。", "## 二甲\n\n正文乙。你好"], ["## 二甲\n\n正文乙。\n\n末段甲", "## 二甲\n\n正文乙。你好\n\n末段甲"], ["## 全新", null]]) {
    const now = assembleMarkdown(DECK, [theirs!], 1);
    assert.equal(boxText(composing, reportSlides(now), 1), `${PAGES[1]}ni'hao`, "the letters stay on screen");
    const ended = endComposing(now, composing, 1, `${PAGES[1]}你好`), edited = editOver(ended.over, ended.markdown, now);
    if (both) assert.deepEqual("merged" in edited && reportSlides(edited.merged)[1], both);
    else assert.deepEqual(edited, { mine: assembleMarkdown(now, [`${PAGES[1]}你好`], 1), slide: 1, was: PAGES[1] }, "with their words gone the person is asked");
  }
});

test("the caret says which of the box's slides is selected", () => {
  const { typed } = typeText(DECK, null, 1, "甲\n---\n乙\n---\n\n");
  assert.deepEqual([0, 1, 6, 7, 12].map((at) => caretSlide(typed, at)), [1, 1, 2, 2, 2]);
  assert.equal(caretSlide(typeText(DECK, null, 1, "甲").typed, 1), 1);
});

test("a box that stands for two slides: what was composed goes into the one it was typed in, when somebody changed the other", () => {
  const { typed } = typeText(DECK, null, 1, "## 甲\n\n---\n\n## 乙");
  const now = `${["# 一", "## 甲改", "## 乙", "## 三", "## 四"].join("\n\n---\n\n")}\n`;
  const ended = endComposing(now, { ...typed, composing: typed.text }, 2, `${typed.text}你好`), edited = editOver(ended.over, ended.markdown, now);
  assert.deepEqual("merged" in edited && reportSlides(edited.merged), ["# 一", "## 甲改", "## 乙你好", "## 三", "## 四"]);
});
