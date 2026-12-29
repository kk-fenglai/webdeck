// A code block someone leaves open in one slide must not reach the next one, whoever wrote it.
process.env.WEBDECK_AI_MOCK = "1";
import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { buildDeck } from "../../../../packages/deck/src/markdown";
import { themeCss } from "../../../../packages/deck/src/theme-css";
import { db } from "../db";
import { decks, members, orgs, users } from "../db/schema";
import type { Membership } from "../spaces";
import { applySplice, inlineMarkdown, type InlineNode } from "../inline-edit";
import { liveIsOutdated } from "./live";
import { assembleMarkdown, removeSlide, reportSlides } from "./turn";

let org: typeof orgs.$inferSelect;
let who: Membership;
before(async () => {
  await migrated();
  await db.insert(users).values({ id: "a", email: "a@example.com", name: "甲" });
  [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" }).returning();
  who = { org, user: { id: "a", email: "a@example.com", name: "甲" }, member } as Membership;
});
const deck = async (markdown: string) => (await db.insert(decks).values({ orgId: "org", ownerId: "a", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown }).returning())[0];
const read = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0].markdown;

const OPEN = "## 二\n\n```\n没有关上";
const LATER = ["## 三\n\n```\n有头有尾\n```", "## 四"];
const text = (slides: string[]) => `${slides.join("\n\n---\n\n")}\n`;

test("a slide with an open code block leaves the others as they are, whichever way it is written", async () => {
  const start = text(["# 一", "## 二", ...LATER]);
  const { saveTurn } = await import("./store");
  const { createPage, updatePage } = await import("../connector/pages");
  const turn = async (slideIndex: number | null, slides: string[]) => {
    const row = await deck(start);
    await saveTurn({ deck: row, org, userId: "a", instruction: "改", slideIndex, slides, values: [], charts: [], reply: "好", lang: null, noticeLang: "zh", rejected: [], userText: "" });
    return read(row.id);
  };
  const connector = async (change: object) => {
    const row = await deck(start);
    await updatePage(who, { id: row.id, revision: row.updatedAt.toISOString(), ...change });
    return read(row.id);
  };
  const ways: Record<string, string> = {
    "the text box": assembleMarkdown(start, [OPEN], 1),
    "the AI, one slide": await turn(1, [OPEN]),
    "the AI, all slides": await turn(null, ["# 一", OPEN, ...LATER]),
    "Claude, one slide": await connector({ slide: { number: 2, markdown: OPEN } }),
    "Claude, all slides": await connector({ slides: ["# 一", OPEN, ...LATER] }),
    "Claude, a new page": await read((await createPage(who, { title: "新", slides: ["# 一", OPEN, ...LATER] })).id),
  };
  for (const [way, saved] of Object.entries(ways)) {
    const slides = reportSlides(saved);
    assert.equal(slides.length, 4, `${way}: ${saved}`);
    assert.equal(slides[0], "# 一", way);
    assert.ok(slides[1].startsWith(OPEN), way);
    assert.deepEqual(slides.slice(2), LATER, way);
  }
});

test("a slide that begins with ---, or holds one, never turns into settings nobody sees", () => {
  assert.deepEqual(reportSlides(assembleMarkdown(text(["# 一", "## 二"]), ["---\n# 一\n\n---\n\n## 新"], 0)), ["# 一", "## 新", "## 二"]);
  const whole = "---\ntitle: 报价\ntheme: vault\n---\n\n# 一\n\n---\n\n## 二";
  for (const saved of [assembleMarkdown("", [whole], null), assembleMarkdown("# 旧\n", [whole], 0)]) {
    assert.ok(saved.startsWith("---\ntitle: 报价\ntheme: vault\n---\n"), saved);
    assert.deepEqual(reportSlides(saved), ["# 一", "## 二"]);
  }
});

function dice(seed: number) {
  let x = seed;
  return (n: number) => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return (x >>> 8) % n; };
}

test("5000 random decks with fences left open: changing or removing one slide leaves the rest to the letter, and saving again changes nothing", () => {
  const roll = dice(20261223);
  const LINES = ["```", "~~~", "````", "```js", "~~~ text", "```x```", "- ```", "- item", "  ```", "   ~~~", "    ```", "> ```", "text", "  text", "", "", "???", "## h"];
  const slide = () => ["甲", ...Array.from({ length: roll(9) }, () => LINES[roll(LINES.length)]), ...(roll(3) ? [] : ["乙"])].join("\n");
  for (let round = 0; round < 5000; round++) {
    const slides = Array.from({ length: 2 + roll(5) }, slide);
    const saved = assembleMarkdown("", slides, null);
    const pages = reportSlides(saved);
    assert.equal(pages.length, slides.length, `round ${round}\n${saved}`);
    assert.equal(assembleMarkdown("", pages, null), saved, `round ${round}: again`);
    const at = roll(slides.length);
    const changed = reportSlides(assembleMarkdown(saved, [slide()], at));
    assert.deepEqual(changed.filter((_, i) => i !== at), pages.filter((_, i) => i !== at), `round ${round}: changed ${at}`);
    assert.deepEqual(reportSlides(removeSlide(saved, at)), pages.filter((_, i) => i !== at), `round ${round}: removed ${at}`);
  }
});

test("an old deck with an open block is not changed or offered for publishing by being opened", () => {
  const old = "# 一\n\n```\n没有关上\n\n---\n\n## 二\n";
  const data = { values: {}, charts: {} };
  const html = buildDeck(old, { for: "readers", meta: { title: "旧", theme: "vault" }, themeCss }).html;
  reportSlides(old);
  assert.equal(liveIsOutdated({ kind: "slides", customerName: null, brand: {}, title: "旧", theme: "vault", markdown: old, data }, { markdown: old, html, data }), false);
});

const words = (s: string): InlineNode => ({ nodeType: 1, tagName: "P", textContent: s, childNodes: [{ nodeType: 3, textContent: s, childNodes: [] }] });
test("---, ~~~ and ??? typed into the page are shown as they are", () => {
  const src = "# 一\n\n正文\n\n后面\n\n---\n\n## 二\n";
  const start = src.indexOf("正文");
  for (const typed of ["---", "----", "- - -", "~~~", "~~~~", "~~~js", "~~~a~~~", "???", "```", "***", "___"]) {
    const next = applySplice(src, { start, end: start + 2, text: inlineMarkdown(words(typed)) });
    const { html, slides } = buildDeck(next, { for: "readers", themeCss });
    assert.equal(slides, 2, typed);
    assert.ok(html.includes(`<p>${typed}</p>`), `${typed}: ${html.slice(html.indexOf("<main"), html.indexOf("</main>"))}`);
    assert.ok(html.includes("<p>后面</p>"), typed);
  }
  for (const typed of ["---", "~~~", "???"]) {
    const table = `| 名 |\n|---|\n| 甲 |\n${inlineMarkdown(words(typed), true)}\n\n---\n\n## 二\n`;
    const { html, slides } = buildDeck(table, { for: "readers", themeCss });
    assert.equal(slides, 2, typed);
    assert.ok(html.includes(`<td>${typed}</td>`), typed);
  }
});

test("a translation goes on after an open code block, and leaves the code alone", async () => {
  const { translateMarkdown } = await import("../ai/translate");
  const { markdown } = await translateMarkdown({ orgId: "org", deckId: (await deck("# x")).id, userId: "a", from: "zh-CN", to: "de", signal: new AbortController().signal, markdown: "# 一\n\n~~~\ncode\n\n---\n\n## 二\n\n- ```\n  list\n  ```\n\n---\n\n## 三\n" });
  assert.equal(markdown, "# [de] 一\n\n~~~\ncode\n\n---\n\n## [de] 二\n\n- ```\n  list\n  ```\n\n---\n\n## [de] 三\n");
});

test("only the deck package decides what a code block is", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const own = ["app", "components", "lib"].flatMap((dir) => readdirSync(root + dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /(?<!\.test)\.tsx?$/.test(f))
    .filter((f) => /```\|~~~|~~~\|```|`\{3,\}\|~\{3,\}/.test(readFileSync(root + f, "utf8")));
  assert.deepEqual(own, [], "use splitSlides, slideSpans or codeLines from @webdeck/deck");
});
