// Where a deck is cut into slides when its text has code blocks in it: whole ones, and ones nobody closed.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { marked, type Token } from "marked";
import { buildDeck, parseFrontmatter, slideSpans, splitSlides } from "./markdown";
import { themeCss } from "./theme-css";

/** The rule until 2026-12-23: every line of backticks or tildes switched "in code" on or off, whatever it belonged to. */
function splitBefore(body: string): string[] {
  const slides: string[] = [];
  let cur: string[] = [];
  let fence = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && /^---\s*$/.test(line)) { slides.push(cur.join("\n")); cur = []; continue; }
    cur.push(line);
  }
  slides.push(cur.join("\n"));
  return slides.filter((s) => s.trim().length);
}

/** The same numbers on every run, so that a failure can be looked at again. */
function dice(seed: number) {
  let x = seed;
  return (n: number) => {
    x = (x + 0x6d2b79f5) | 0;
    let y = Math.imul(x ^ (x >>> 15), 1 | x);
    y = (y + Math.imul(y ^ (y >>> 7), 61 | y)) ^ y;
    return ((y ^ (y >>> 14)) >>> 0) % n;
  };
}

const main = (src: string) => {
  const { html } = buildDeck(src, { for: "readers", themeCss });
  return html.slice(html.indexOf("<main"), html.indexOf("</main>"));
};
/** A deck of `slides` that no code block can reach across: each is built on its own. */
const apart = (slides: string[]) => slides.map((s) => main(`${s}\n`).replace(/<\/?main[^>]*>/g, "").replace(/data-index="\d+"/, "").trim());
const shown = (src: string) => main(src).replace(/<\/?main[^>]*>/g, "").replace(/ data-index="\d+"/g, " ").split(/(?=<section class=)/).map((s) => s.trim()).filter(Boolean);

const WHOLE = [
  "正文 with text", "- 甲\n- 乙\n  - 丙", "1. one\n2. two", "> 引用\n> 第二行", "| a | b |\n|---|---|\n| 1 | 2 |", "<!-- .class: cover -->\n# 封面", "价格 {{v:price}}", "a `---` b ``x ` y``",
  "```\nplain\n```", "```yaml\na: 1\n---\nb: 2\n```", "~~~\na\n---\nb\n~~~", "```js\nconst a = 1;\n```\n\n~~~\nb\n~~~", "`````\nlong\n---\n`````", "~~~~ text\n---\n~~~~",
  "````md\n```js\nconst a = 1;\n```\n````", "~~~md\n```js\nconst a = 1;\n```\n~~~", "````\n```\n```\n````", "- item\n\n  ```js\n  let b;\n  ```\n\n- next", "1. step\n   ```\n   run\n   ```", "> ```\n> quoted\n> ```",
  "    ```\n    four spaces\n    ```", "text\n\n???\n\n说慢一点\n\n```\nnote\n```",
];

test("every sample in this repository is cut and shown as before", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const files = ["README.md", ...["examples", "docs", "themes"].flatMap((dir) => readdirSync(root + dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))].filter((f) => f.endsWith(".md"));
  assert.ok(files.length > 30, `${files.length} files`);
  for (const file of files) {
    const { body } = parseFrontmatter(readFileSync(root + file, "utf8"));
    assert.deepEqual(splitSlides(body), splitBefore(body), file);
  }
});

test("20000 random decks whose code blocks are all closed are cut as before, letter for letter", () => {
  const roll = dice(20261223);
  let withCode = 0;
  for (let round = 0; round < 20000; round++) {
    const slides = Array.from({ length: 1 + roll(6) }, (_, i) => [`## ${round}-${i}`, ...Array.from({ length: roll(4) }, () => WHOLE[roll(WHOLE.length)])].join("\n\n"));
    const nl = roll(4) ? "\n" : "\r\n";
    const body = (slides.join("\n\n---\n\n") + (roll(2) ? "\n" : "")).replaceAll("\n", nl);
    if (/```|~~~/.test(body)) withCode++;
    assert.deepEqual(splitSlides(body), splitBefore(body), `round ${round}`);
    assert.equal(splitSlides(body).length, slides.length, `round ${round}`);
  }
  assert.ok(withCode > 10000, `${withCode} with code`);
});

test("400 of them look the same built together and slide by slide", () => {
  const roll = dice(5);
  for (let round = 0; round < 400; round++) {
    const slides = Array.from({ length: 1 + roll(4) }, (_, i) => `## ${round}-${i}\n\n${WHOLE[roll(WHOLE.length)]}\n\n${WHOLE[roll(WHOLE.length)]}`);
    assert.deepEqual(shown(slides.join("\n\n---\n\n")).map((s) => s.replace(/\s+/g, " ")), apart(slides).map((s) => s.replace(/\s+/g, " ")), `round ${round}`);
  }
});

const cut = (body: string) => splitSlides(body).map((s) => s.trim());

test("a code block nobody closed ends with its slide", () => {
  assert.deepEqual(cut("# 一\n\n```\ncode\n\n---\n\n## 二\n\n---\n\n## 三"), ["# 一\n\n```\ncode", "## 二", "## 三"]);
  assert.deepEqual(cut("# 一\n\n~~~\ncode\n\n---\n\n## 二\n\n```\na\n---\nb\n```\n\n---\n\n## 三"), ["# 一\n\n~~~\ncode", "## 二\n\n```\na\n---\nb\n```", "## 三"]);
});

test("a later slide's code block, opened with its language, does not close it", () => {
  assert.deepEqual(cut("# 一\n\n```\ncode\n\n---\n\n## 二\n\n```js\nlet a;\n```\n\n---\n\n## 三"), ["# 一\n\n```\ncode", "## 二\n\n```js\nlet a;\n```", "## 三"]);
});

test("code within a sentence, a code block in a list, and marks of another kind or length do not take in the next slide", () => {
  for (const slide of ["```x``` 是代码", "- ```\n  code\n  ```", "1. ```js\n   code\n   ```\n2. 二", "````\n```\n````", "~~~\n```\n~~~", "```\n~~~\n```", "- a\n\n  ```\n  没有关上", "    ```\n    四格"]) {
    assert.deepEqual(cut(`${slide}\n\n---\n\n## 二\n\n---\n\n## 三`), [slide.trim(), "## 二", "## 三"], slide);
  }
});

test("a --- in code that shows code stays in it", () => {
  for (const slide of ["````md\n```js\na\n```\n\n---\n\n```js\nb\n```\n````", "~~~md\n```js\na\n```\n---\n```js\nb\n```\n~~~", "```\na\n~~~\n---\nb\n```", "~~~\n---\n```js\n~~~"]) {
    assert.deepEqual(cut(`${slide}\n\n---\n\n## 二`), [slide, "## 二"], slide);
  }
});

/** The lines of `slide` that are only "---" and that the renderer does not show as code. */
function loose(slide: string): number {
  const all = slide.split("\n").filter((l) => /^---\s*$/.test(l)).length;
  const inCode = marked.lexer(slide).filter((t: Token) => t.type === "code").flatMap((t: Token) => t.raw.split("\n")).filter((l) => /^---\s*$/.test(l)).length;
  return all - inCode;
}

test("10000 random decks with fences of every kind anywhere: a --- is kept in a slide only where the renderer shows code", () => {
  const roll = dice(99);
  const LINES = ["```", "```", "~~~", "````", "~~~~", "```js", "~~~ text", "````md", "```x```", "- ```", "- item", "1. ```js", "  ```", "   ~~~", "    ```", "> ```", "> quote", "text", "  text", "", "", "---", "---", "---", "## h"];
  let kept = 0;
  const wrong: string[] = [];
  for (let round = 0; round < 10000; round++) {
    const body = Array.from({ length: 2 + roll(16) }, () => LINES[roll(LINES.length)]).join("\n");
    const slides = splitSlides(body);
    for (const slide of slides) {
      if (/^---$/m.test(slide)) kept++;
      if (loose(slide)) wrong.push(`round ${round}\n${body}\n=>\n${slide}`);
    }
    assert.deepEqual(slideSpans(body).map((s) => body.slice(s.start, s.end)), slides, `round ${round}`);
  }
  assert.equal(wrong.length, 0, `${wrong.length} decks\n${wrong.slice(0, 6).join("\n=====\n")}`);
  assert.ok(kept > 200, `${kept} kept`);
});

test("a long deck of fences is cut in a moment", () => {
  const body = Array.from({ length: 20000 }, (_, i) => ["```", "---", "~~~~ a", "---", "`````js"][i % 5]).join("\n");
  const from = performance.now();
  splitSlides(body);
  assert.ok(performance.now() - from < 2000);
});
