// Every number, price, size and link of a page is still there after it is translated, whatever the AI does to the markers
// that stand for them. A text whose markers do not come back as they were sent keeps its original, and its author is told.
// A server in this process plays the AI.
import { model, project, translates, who } from "../test-turns";
import { actAs, form } from "../test-session";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { isValidElement, type ReactNode } from "react";
import { eq } from "drizzle-orm";
import { buildDeck } from "../../../../packages/deck/src/markdown";
import { db } from "../db";
import { decks, deckTranslations } from "../db/schema";

beforeEach(() => { model.refuse = null; });

const PAGE = `---
title: 报价 2026
lang: zh-CN
---

# 标题 US$1.20 起

正文起订量 500 件，见 [官网](https://a.example/p?x=1)

- 列表尺寸 10mm*20mm，交期 30 天

| 型号 | 单价 |
| --- | --- |
| 格子 A 12 台 | 88 |

???
备注讲 3 分钟，用 {{v:rev}}
`;
/** A text of each kind on PAGE, by a word only it has. */
const KINDS = { "the title in the settings": "报价", "a heading": "标题", "a sentence": "正文", "a list": "列表", "a cell": "格子", "the speaker notes": "备注" };
/** What the AI may do to a text with markers, so that they are not the ones it was sent. */
const WRONG: Record<string, (text: string) => string> = {
  "one left out": (t) => t.replace(/⟦\d+⟧/, ""),
  "one that was not sent": (t) => `${t} ⟦9999⟧`,
  "one there twice": (t) => `${t} ${/⟦\d+⟧/.exec(t)![0]}`,
  "one in place of another": (t) => t.replace(/⟦\d+⟧/, "⟦9999⟧"),
  "another text's in place of its own": (t) => t.replace(/⟦(\d+)⟧/, (_, n) => `⟦${n === "0" ? 1 : 0}⟧`),
  "one broken": (t) => t.replace(/⟧/, ""),
  "one broken beside the whole ones": (t) => `${t} ⟦1`,
};
const translated = (t: string) => `Ü ${t}`;

async function translate(markdown: string, answer: (text: string) => string | undefined) {
  const { translateMarkdown } = await import("./translate");
  translates(answer);
  return translateMarkdown({ orgId: who().org.id, deckId: await project("slides"), userId: who().user.id, markdown, from: "zh-CN", to: "de" });
}
const line = (markdown: string, word: string) => markdown.split("\n").find((l) => l.includes(word))!;

for (const [what, wrong] of Object.entries(WRONG)) {
  test(`a text whose markers come back with ${what} keeps its original`, async () => {
    for (const [kind, word] of Object.entries(KINDS)) {
      const { markdown } = await translate(PAGE, (t) => translated(t.includes(word) ? wrong(t) : t));
      if (kind === "a cell") assert.equal(line(markdown, word), "| 格子 A 12 台 | Ü 88 |");
      else assert.equal(line(markdown, word), line(PAGE, word), kind);
      for (const other of Object.values(KINDS)) if (other !== word) assert.match(line(markdown, other), /Ü/, `${kind}: ${other}`);
    }
  });
}

test("markers in another order are a translation like any other", async () => {
  const { markdown } = await translate("尺寸 10 和 20，见 https://a.example/x", (t) => `Siehe ${[...t.matchAll(/⟦\d+⟧/g)].map(([m]) => m).reverse().join(" und ")}`);
  assert.equal(markdown, "Siehe https://a.example/x und 20 und 10 ");
});

test("a ⟦ the author typed stays", async () => {
  assert.equal((await translate("记号 ⟦5⟧ 和 ⟦甲⟧", translated)).markdown, "Ü 记号 ⟦5⟧ 和 ⟦甲⟧");
});

test("a page with Windows line ends, or another character that ends a line, is translated like any other", async () => {
  const { markdown } = await translate(PAGE.replaceAll("\n", "\r\n"), translated);
  assert.equal(markdown, (await translate(PAGE, translated)).markdown);
  for (const end of ["\u2028", "\u2029"]) assert.equal((await translate(`# 一${end}二\n`, translated)).markdown, `# Ü 一${end}二\n`);
});

test("the line that starts the speaker notes is not sent to the AI", async () => {
  for (const start of ["???", "???  "]) {
    const markdown = `# 一\n\n${start}\n备注\n\n---\n\n## 二\n\n${start}\n备注二\n`;
    const sent: string[] = [];
    const out = (await translate(markdown, (t) => { sent.push(t); return translated(t); })).markdown;
    assert.deepEqual(sent, ["一", "备注", "二", "备注二"]);
    assert.equal(out, `# Ü 一\n\n${start}\nÜ 备注\n\n---\n\n## Ü 二\n\n${start}\nÜ 备注二\n`);
    const { html } = buildDeck(out, { for: "readers", themeCss: () => "" });
    assert.ok(!html.includes("?".repeat(3)), "the page shows it");
  }
  assert.equal((await translate("???? 什么", translated)).markdown, "Ü ???? 什么");
});

// ---------- what its author is told ----------

function shown(node: ReactNode, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((n) => shown(n, out));
  else if (isValidElement(node)) for (const value of Object.values(node.props as Record<string, unknown>)) if (isValidElement(value) || Array.isArray(value) || typeof value === "string") shown(value as ReactNode, out);
  return out;
}
const slides = async (markdown: string) => { const id = await project("slides"); await db.update(decks).set({ markdown }).where(eq(decks.id, id)); return id; };
/** The languages window as someone sees it at `query`. */
async function panel(id: string, query: URLSearchParams, lang = "zh"): Promise<string> {
  const { TranslationsPanel } = await import("../../app/(studio)/slides/[id]/translations-panel");
  const [deck] = await db.select().from(decks).where(eq(decks.id, id));
  const translations = await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, id));
  const { value } = await actAs(who().user.id, async () => shown(await TranslationsPanel({ deck, pub: null, translations, publishedLangs: [], msg: { done: query.get("done") ?? undefined, untranslated: query.get("untranslated") ?? undefined, error: null } })), { cookies: { lang } });
  return value!.join("\n");
}
async function run(action: "translateSlides" | "translateAllStaleSlides", id: string, answer: (t: string) => string | undefined, lang = "de") {
  translates(answer);
  const actions = await import("../../app/(admin)/slides/actions");
  return (await actAs(who().user.id, () => actions[action](form({ id, lang })))).to!.searchParams;
}
const HEAD = "Deutsch 版本有 {n} 处没有翻译，保留了原文：";
const head = (n: number) => HEAD.replace("{n}", String(n));

test("the author reads which texts were left as they are, in their own language", async () => {
  // the last two cells hold nothing but a number: as it stands is how it should be
  const id = await slides("# 标题\n\n起订量 500 件\n\n**粗** 字 `x`\n\n| A\\|B 12 格 | 500 |\n| --- | --- |\n| 甲 | 7 |\n");
  const query = await run("translateSlides", id, (t) => t.replace(/⟦\d+⟧/g, ""));
  const zh = await panel(id, query);
  for (const text of ["已生成 Deutsch 版本。", head(3), "起订量 500 件", "粗 字 x", "A|B 12 格", "可以点「重新翻译」再试一次。"]) assert.ok(zh.includes(text), `${text}\n${zh}`);
  assert.ok(!/标题|甲|另外还有/.test(zh), zh);
  const en = await panel(id, query, "en");
  assert.ok(en.includes("Not translated in the Deutsch version, kept in the original wording (3):"), en);
  assert.ok(en.includes("Click “Re-translate” to try again."), en);
});

test("a text the AI leaves out or answers with nothing is told too", async () => {
  for (const nothing of [undefined, "", " "]) {
    const id = await slides("# 甲\n\nA\\|B 乙\n\n500\n");
    const said = await panel(id, await run("translateSlides", id, () => nothing));
    assert.ok(said.includes(head(2)) && said.includes("甲") && said.includes("A|B 乙"), said);
  }
});

test("of many texts the first five are shown and the rest counted, long ones are cut, and the address stays short", async () => {
  const id = await slides(Array.from({ length: 300 }, (_, i) => `第 ${i + 1} 句${"长".repeat(i === 1 ? 200 : 1)}`).join("\n\n"));
  const query = await run("translateSlides", id, () => "");
  const said = await panel(id, query);
  assert.ok(said.includes(head(300)) && said.includes("另外还有 295 处。"), said);
  assert.ok(said.includes("第 5 句长") && !said.includes("第 6 句"), said);
  assert.ok(said.includes(`第 2 句${"长".repeat(75)}…`) && !said.includes("长".repeat(76)), said);
  assert.ok(query.toString().length < 200, query.toString());
  assert.ok((await panel(id, query, "en")).includes("And 295 more."));
  const more = new URLSearchParams({ untranslated: query.get("untranslated")!.replace(":300:", ":301:") });
  assert.ok(!(await panel(id, more)).includes("没有翻译"), "more than the page has");
});

test("nothing is said when everything was translated, also after an attempt that was not", async () => {
  const id = await slides("# 起订量 500 件\n");
  assert.ok((await panel(id, await run("translateSlides", id, () => ""))).includes(head(1)));
  const query = await run("translateSlides", id, translated);
  assert.ok(!query.has("untranslated"));
  assert.ok(!(await panel(id, query)).includes("没有翻译"));
});

test("several languages at once: each has its own list, and one that fails does not hide the others", async () => {
  const id = await slides("# 起订量 500 件\n");
  for (const lang of ["de", "fr"]) await db.insert(deckTranslations).values({ deckId: id, lang, markdown: "x", stale: true });
  const said = await panel(id, await run("translateAllStaleSlides", id, () => ""));
  for (const lang of ["Deutsch", "Français"]) assert.ok(said.includes(`${lang} 版本有 1 处没有翻译，保留了原文：`), said);
  await db.update(deckTranslations).set({ stale: true }).where(eq(deckTranslations.deckId, id));
  const query = await run("translateAllStaleSlides", id, () => { model.refuse = { status: 402 }; return ""; });
  assert.ok(query.has("error"), query.toString());
  assert.equal((await panel(id, query)).match(/版本有 1 处没有翻译/g)?.length, 1);
});

test("the list is gone once the original has changed", async () => {
  const id = await slides("# 起订量 500 件\n");
  const query = await run("translateSlides", id, () => "");
  await db.update(decks).set({ markdown: "# 别的\n\n起订量 500 件\n" }).where(eq(decks.id, id));
  assert.ok(!(await panel(id, query)).includes("没有翻译"));
});

test("an address someone made up says nothing", async () => {
  const markdown = "# 甲\n\n乙\n\n丙\n";
  const id = await slides(markdown);
  await run("translateSlides", id, translated);
  const mark = (await import("../slides/draft")).markOf(markdown);
  const says = async (untranslated: string) => (await panel(id, new URLSearchParams({ untranslated }))).includes("没有翻译");
  assert.ok(await says(`${mark}~de:2:0.2`), "one that is right");
  for (const kept of ["", "x", mark, `x~de:1:0`, `${mark}~fr:1:0`, `${mark}~<b>:1:0`, `${mark}~de:1:3`, `${mark}~de:1:-1`, `${mark}~de:1:0.5x`, `${mark}~de:2:1.1`, `${mark}~de:2:1.0`, `${mark}~de:2:0`, `${mark}~de:0:`, `${mark}~de:9:0.1.2`, `${mark}~de:999999:0.1.2`, `${mark}~de:1:01`, `${mark}~de:1e0:0`]) assert.ok(!(await says(kept)), kept);
  assert.equal((await panel(id, new URLSearchParams({ untranslated: `${mark}~de:1:0~de:1:1` }))).match(/没有翻译/g)?.length, 1);
});
