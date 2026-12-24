// A page with a table keeps every cell when it is translated, and each text stays in its own cell, whatever the AI answers.
// The page is built before and after, and the cells a reader gets are compared. A server in this process plays the AI.
import { model, project, who } from "../test-turns";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildDeck, decodeEntities } from "../../../../packages/deck/src/markdown";
import { db } from "../db";
import { glossary } from "../db/schema";

type Answer = (text: string) => string | undefined;
type Cell = { text: string; align: string };

beforeEach(async () => { await db.delete(glossary); });

/** The AI answers each text with what `answer` makes of it, and leaves out those it makes undefined. */
async function translate(markdown: string, answer: Answer): Promise<string> {
  const { translateMarkdown } = await import("./translate");
  model.plain = {
    toJSON() {
      const { messages } = JSON.parse(model.sent.at(-1)!) as { messages: { role: string; content: string }[] };
      const { segments } = JSON.parse(messages.find((m) => m.role === "user")!.content) as { segments: { id: number; text: string }[] };
      return { segments: segments.flatMap(({ id, text }) => { const said = answer(text); return said === undefined ? [] : [{ id, text: said }]; }) };
    },
  };
  return (await translateMarkdown({ orgId: who().org.id, deckId: await project("slides"), userId: who().user.id, markdown, from: "zh-CN", to: "de" })).markdown;
}

/** The tables on the built page: rows of cells, as a reader sees them. */
function tables(markdown: string): Cell[][][] {
  const { html } = buildDeck(markdown, { for: "readers", themeCss: () => "" });
  return [...html.matchAll(/<table>[\s\S]*?<\/table>/g)].map(([table]) =>
    [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
      [...row.matchAll(/<t[hd]([^>]*)>([\s\S]*?)<\/t[hd]>/g)].map(([, attrs, inside]) => ({
        text: decodeEntities(inside.replace(/<[^>]+>/g, "")).trim(),
        align: /align="(\w+)"/.exec(attrs)?.[1] ?? "",
      }))));
}

/** After translating, every cell stands where it stood and reads `reads(what it read before)`. */
async function keeps(markdown: string, answer: Answer = (t) => `译${t}`, reads = (before: string) => `译${before}`) {
  const before = tables(markdown);
  assert.ok(before.length, `no table on the page: ${markdown}`);
  const translated = await translate(markdown, answer);
  const after = tables(translated);
  // one at a time: a difference in a long list of tables takes minutes to print
  before.forEach((table, i) => assert.deepEqual(after[i], table.map((row) => row.map((c) => ({ ...c, text: c.text && reads(c.text) }))), `table ${i + 1} of\n${translated.slice(0, 2000)}`));
  assert.equal(after.length, before.length);
}

test("a cell with an escaped | stays one cell, and numbers, sizes and models stay to the letter", async () => {
  const table = "| 型号 | 规格 | 尺寸 | 交期 |\n| --- | --- | --- | --- |\n| A\\|B | `x\\|y` | 10mm*20mm | 3~5 |\n| <A1> | C\\|D\\|E | 10*20*30 mm | 8~10 天 |";
  await keeps(table);
  await keeps(table, (t) => t, (before) => before);
});

test("the row that sets the columns is not translated, however it is written", async () => {
  for (const row of ["| --- | --- |", "| :--- | ---: |", "| :---: | :-: |", "| - | - |", "|:-|-:|", "| ----- | ---- |", "--- | :---:", ":- | -"]) {
    await keeps(`| 名 | 价 |\n${row}\n| 甲 | 乙 |`);
  }
});

test("every cell is translated also without a | at the start or the end of the row", async () => {
  for (const rows of ["| 名 | 价\n| --- | ---\n| 甲 | 乙", "名 | 价 |\n--- | --- |\n甲 | 乙 |", "名 | 价\n--- | ---\n甲 | 乙\n丙 | 丁", "|名|价|\n|---|---|\n|甲|乙|", "| 名 |\n| --- |\n甲"]) await keeps(rows);
});

test("a cell without a text, a row that is too short and a row that is too long stay so", async () => {
  await keeps("| 名 |  | 价 |\n| --- | --- | --- |\n|  | 甲 |  |\n| 乙 |\n| 丙 | 丁 | 戊 | 己 |");
});

test("a table in a list, in a quote, after a sentence, in the speaker notes and with Windows line ends", async () => {
  const table = ["| 名 | 价 |", "| :-- | --: |", "| A\\|B | 乙 |"];
  await keeps(`- 一\n\n${table.map((l) => `  ${l}`).join("\n")}\n- 二`);
  await keeps(table.map((l) => `> ${l}`).join("\n"));
  await keeps(`价格如下\n${table.join("\n")}\n\n完`);
  await keeps(`# 一\n\n???\n${table.join("\n")}`);
  await keeps("> 名 | 价\n> --- | ---\n> 甲 | 乙\n\n- 名 | 价\n  --- | ---\n  甲 | 乙\n- > 名 | 价\n  > :-- | ---\n  > 甲 | 乙");
  await keeps([...table, "", "---", "", ...table, ""].join("\r\n"));
  await keeps(`---\ntitle: 报价\nlang: zh-CN\n---\n\n# 一\n\n${table.join("\n")}\n\n---\n\n${table.join("\n")}\n`);
});

test("a table after a slide with an open code block, and one right before the speaker notes", async () => {
  const table = "| 名 | 价 |\n| :-- | --- |\n| 甲 | 乙 |";
  await keeps(`# 一\n\n~~~\n没有关上\n\n---\n\n${table}`);
  await keeps(`${table}\n???\n备注`, (t) => (t === "???" ? t : `译${t}`));
});

/** What the AI may add to a text, and what a reader then sees behind it. */
const ADDS: [string, string][] = [
  ["甲|乙", "甲|乙"], ["甲\\|乙", "甲|乙"], ["甲\\\\|乙", "甲\\|乙"], ["|", "|"], ["`a|b`", "a|b"], ["甲\n乙", "甲 乙"], ["甲\r\n\r\n乙\n", "甲 乙"], ["甲\\", "甲\\"], ["", ""],
];

test("a | or a new line in the answer stays inside the cell", async () => {
  for (const [adds, seen] of ADDS) {
    for (const table of ["| 名 | 价 |\n| --- | --- |\n| 丙 | 丁 |", "|名|价|\n|---|---|\n|丙|丁|", "名 | 价\n--- | ---\n丙 | 丁"]) await keeps(table, (t) => t + adds, (before) => before + seen);
  }
});

test("an answer that would start a list or a heading stays inside the cell", async () => {
  for (const start of ["1. ", "- ", "# ", "> "]) await keeps("名 | 价\n--- | ---\n丙 | 丁", (t) => start + t, (before) => start + before);
});

test("a cell the AI leaves out or answers with nothing keeps its text", async () => {
  for (const nothing of [undefined, "", "  ", "\n"]) {
    for (const table of ["| 名 | 价 |\n| --- | --- |\n| 丙 | 3~5 |", "名 | 价\n--- | ---\n丙 | 3~5"]) await keeps(table, (t) => (t === "丙" ? nothing : `译${t}`), (before) => (before === "丙" ? before : `译${before}`));
  }
});

test("a fixed word with a | or a new line in its translation stays inside the cell", async () => {
  await db.insert(glossary).values([{ orgId: who().org.id, term: "水泵", translations: { de: "Pumpe|P1" } }, { orgId: who().org.id, term: "阀", translations: { de: "Ventil\nV" } }]);
  await keeps("| 水泵 | 价 |\n| --- | --- |\n| 大水泵 | 阀 |", (t) => t, (before) => before.replace("水泵", "Pumpe|P1").replace("阀", "Ventil V"));
  assert.equal(await translate("# 水泵\n\n水泵 A|B", (t) => t), "# Pumpe|P1\n\nPumpe|P1 A|B");
});

test("400 random tables keep their cells, whatever the AI answers", async () => {
  let x = 20261224;
  const roll = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return (x >> 8) % n; };
  const PARTS = ["A\\|B", "3~5", "10mm*20mm", "<A1>", "`c\\|d`", "**粗**", " ", "\\\\", "词"];
  let made = 0;
  // the name of a cell has no digits: those are kept from the AI
  const name = () => `k${String(made++).replace(/\d/g, (d) => "abcdefghij"[+d])}z`;
  const cell = () => (roll(8) ? name() + Array.from({ length: roll(4) }, () => PARTS[roll(PARTS.length)]).join("").trimEnd() : "");
  const slides = Array.from({ length: 400 }, () => {
    const columns = 2 + roll(4);
    const [open, close] = [["| ", " |"], ["", ""], ["| ", ""], ["", " |"], ["|", "|"]][roll(5)];
    const row = (cells: string[]) => open + cells.join(roll(2) ? " | " : "|") + close;
    const rule = Array.from({ length: columns }, () => ["---", ":--", "--:", ":-:", "-", "-----"][roll(6)]);
    // a row may begin or end without a |, so its first and last cell hold something
    const full = () => Array.from({ length: columns }, (_, i) => (i === 0 || i === columns - 1 ? name() : cell()));
    return [row(full()), row(rule), ...Array.from({ length: 1 + roll(4) }, () => row(full()))].join("\n");
  });
  const adds = (text: string) => { const n = /k([a-j]+)z/.exec(text)?.[1] ?? ""; return [...n].reduce((sum, c) => sum * 10 + c.charCodeAt(0) - 97, 0) % (ADDS.length + 1); };
  const markdown = `${slides.join("\n\n---\n\n")}\n`;
  assert.equal(tables(markdown).length, 400);
  await keeps(markdown, (t) => (adds(t) === ADDS.length ? "" : `${t} ${ADDS[adds(t)][0]}`), (before) => (adds(before) === ADDS.length ? before : `${before} ${ADDS[adds(before)][1]}`.trim()));
});

test("a page without a table is translated as before", async () => {
  for (const [before, after] of [
    ["---\ntitle: 报价\nlang: zh-CN\n---\n\n# 一\n\n正文 A|B 两种\n第二行\n", "---\ntitle: 译报价\nlang: de\n---\n\n# 译一\n\n译正文 A|B 两种\n译第二行\n"],
    ["- 甲 | 乙\n- A\\|B\n1. 丙\n> 丁 | 戊", "- 译甲 | 乙\n- 译A\\|B\n1. 译丙\n> 译丁 | 戊"],
    ["```\n| 名 | 价 |\n| :-- | --- |\n| 甲 | 乙 |\n```\n\n字", "```\n| 名 | 价 |\n| :-- | --- |\n| 甲 | 乙 |\n```\n\n译字"],
    ["<!-- .class: cover -->\n# 一\n\n------\n\n二\n\n???\n备注 a|b", "<!-- .class: cover -->\n# 译一\n\n------\n\n译二\n\n???\n译备注 a|b"],
  ]) assert.equal(await translate(before, (t) => (/^\?+$/.test(t) ? t : `译${t}`)), after);
});

test("only the deck package cuts a table row into cells", () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const files = ["packages/deck/src", "apps/web/lib", "apps/web/app", "apps/web/components"]
    .flatMap((dir) => readdirSync(root + dir, { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
  assert.ok(files.length > 200, `${files.length} files`);
  const CUTS = /\.split\(\s*(?:(["'`])\s*\|\s*\1|\/(?:\\s[*+]|\s)*\\\|(?:\\s[*+]|\s)*\/)/;
  assert.deepEqual(files.filter((f) => CUTS.test(readFileSync(root + f, "utf8"))), [], "it misses an escaped |: use tableCells from @webdeck/deck");
});
