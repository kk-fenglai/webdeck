import test from "node:test";
import assert from "node:assert/strict";
import { applySplice, inlineMarkdown, insertAfter, isPlainInline, removeBlock, shiftRange, type InlineNode } from "./inline-edit";

type Child = string | InlineNode;
const node = (c: Child): InlineNode => (typeof c === "string" ? { nodeType: 3, textContent: c, childNodes: [] } : c);
function el(tagName: string, children: Child[] = [], attrs: Record<string, string> = {}): InlineNode {
  const childNodes = children.map(node);
  return { nodeType: 1, tagName, childNodes, textContent: childNodes.map((c) => c.textContent).join(""), getAttribute: (n) => attrs[n] ?? null };
}
const mark = (source: string, shown: string) => el("SPAN", [shown], { "data-wd-raw": source });
const range = (md: string, text: string): [number, number] => [md.indexOf(text), md.indexOf(text) + text.length];

test("inline marks are written back as their source, whatever they show", () => {
  const block = el("SPAN", ["Founded in ", mark("[[To confirm: year]]", "To confirm: year"), ", capacity ", mark("{{v:cap}}", "5,000"), " ", mark("{{src: a.pdf p.3}}", "a.pdf p.3")]);
  assert.equal(inlineMarkdown(block), "Founded in [[To confirm: year]], capacity {{v:cap}} {{src: a.pdf p.3}}");
});
test("bold, emphasis, code and links keep their syntax, with markers hugging the text", () => {
  const block = el("P", ["a ", el("STRONG", ["bold "]), el("EM", ["it"]), " ", el("CODE", ["x*y"]), " ", el("A", ["site"], { href: "https://e.com" })]);
  assert.equal(inlineMarkdown(block), "a **bold** *it* `x*y` [site](https://e.com)");
  assert.equal(inlineMarkdown(el("P", ["a", el("STRONG", [" "]), "b"])), "a b");
});
test("typed characters that mean something in Markdown are escaped", () => {
  assert.equal(inlineMarkdown(el("P", ["5 * 3 [x] <b> a_b _c &amp; R&D"])), "5 \\* 3 \\[x\\] \\<b> a_b \\_c \\&amp; R&D");
  assert.equal(inlineMarkdown(el("P", ["# not a heading"])), "\\# not a heading");
  assert.equal(inlineMarkdown(el("P", ["- not a list"])), "\\- not a list");
  assert.equal(inlineMarkdown(el("P", ["2024. A year"])), "2024\\. A year");
  assert.equal(inlineMarkdown(el("P", ["-5% and #1"])), "-5% and #1");
  assert.equal(inlineMarkdown(el("TD", ["a | b"]), true), "a \\| b");
});
test("the slides' own marks, typed as words, are words also when the browser keeps the letters apart", () => {
  for (const [parts, source] of [[["{", "{src: a}}"], "&#123;{src: a}}"], [["[", "[待补充: a]]"], "&#91;\\[待补充: a\\]\\]"], [["<", "!-- a -->"], "<\\!-- a -->"], [["{\u200b", "\u200b{v:a}}"], "&#123;{v:a}}"]] as const) assert.equal(inlineMarkdown(el("P", [...parts])), source);
});
test("a block with anything else inside is not offered for editing", () => {
  assert.equal(isPlainInline(el("P", ["a", el("STRONG", ["b", mark("{{v:x}}", "1")])])), true);
  assert.equal(isPlainInline(el("P", ["a", el("IMG")])), false);
  assert.equal(isPlainInline(el("P", [el("STRONG", [el("SUP", ["1"])])])), false);
});

test("enter after a list item adds the next item with the same marker", () => {
  const md = "- one\n- two\n\nAfter";
  const { splice, at } = insertAfter(md, ...range(md, "one"), "new");
  const next = applySplice(md, splice);
  assert.equal(next, "- one\n- new\n- two\n\nAfter");
  assert.equal(next.slice(at, at + 3), "new");
  const ordered = "1. one\n2. two";
  assert.equal(applySplice(ordered, insertAfter(ordered, ...range(ordered, "two"), "x").splice), "1. one\n2. two\n3. x");
  const nested = "- a\n  - b";
  assert.equal(applySplice(nested, insertAfter(nested, ...range(nested, "b"), "c").splice), "- a\n  - b\n  - c");
});
test("enter after a paragraph or a heading adds a paragraph", () => {
  const md = "## Title\n\nPara\n";
  assert.equal(applySplice(md, insertAfter(md, ...range(md, "Title"), "x").splice), "## Title\n\nx\n\nPara\n");
  assert.equal(applySplice(md, insertAfter(md, ...range(md, "Para"), "x").splice), "## Title\n\nPara\n\nx\n");
  const quote = "> said";
  assert.equal(applySplice(quote, insertAfter(quote, ...range(quote, "said"), "more").splice), "> said\n>\n> more");
});
test("removing a block takes its whole line and nothing else", () => {
  const list = "- one\n- two\n\nAfter";
  assert.equal(applySplice(list, removeBlock(list, ...range(list, "two"))), "- one\n\nAfter");
  assert.equal(applySplice(list, removeBlock(list, ...range(list, "one"))), "- two\n\nAfter");
  const paras = "A\n\nB\n\nC";
  assert.equal(applySplice(paras, removeBlock(paras, ...range(paras, "B"))), "A\n\nC");
  assert.equal(applySplice(paras, removeBlock(paras, ...range(paras, "C"))), "A\n\nB\n\n");
  const empty = "- one\n- \n- three";
  assert.equal(applySplice(empty, removeBlock(empty, 8, 8)), "- one\n- three");
});
test("ranges after a splice move with it; ranges inside it are gone", () => {
  const s = { start: 10, end: 14, text: "ab" };
  assert.deepEqual(shiftRange([2, 6], s), [2, 6]);
  assert.deepEqual(shiftRange([14, 20], s), [12, 18]);
  assert.equal(shiftRange([11, 13], s), null);
});
