// The glossary's words are in a translation wherever there is text, and nowhere else: links, data, code and the settings
// of a page stay as they are. A server in this process plays the AI.
import { model, project, translates, who } from "../test-turns";
import test from "node:test";
import assert from "node:assert/strict";
import { db } from "../db";
import { glossary } from "../db/schema";

type Terms = Record<string, string>;
const PUMP: Terms = { pump: "Pumpe" };
/** What the AI may answer: the text as it was sent, or with the glossary's words already in it, as it was asked. */
const AI = {
  "leaves the words": () => (t: string) => t,
  "puts the words in": (terms: Terms) => (t: string) => Object.entries(terms).sort(([a], [b]) => b.length - a.length)
    .reduce<string[]>((parts, [term, to]) => parts.flatMap((p, i) => (i % 2 ? [p] : p.split(term).flatMap((x, j) => (j ? [to || term, x] : [x])))), [t]).join(""),
};

async function translate(markdown: string, terms: Terms, answer: (text: string) => string) {
  const { translateMarkdown } = await import("./translate");
  await db.delete(glossary);
  const rows = Object.entries(terms).map(([term, de]): typeof glossary.$inferInsert => ({ orgId: who().org.id, term, translations: de ? { de } : {} }));
  if (rows.length) await db.insert(glossary).values(rows);
  translates(answer);
  return translateMarkdown({ orgId: who().org.id, deckId: await project("slides"), userId: who().user.id, markdown, from: "zh-CN", to: "de", signal: new AbortController().signal });
}

/** [what, the page, its translation, the glossary] */
const PAGES: [string, string, string, Terms][] = [
  ["a link", "pump [pump](https://a.example/pump)", "Pumpe [Pumpe](https://a.example/pump)", PUMP],
  ["a link within the site", "[pump](/pump)", "[Pumpe](/pump)", PUMP],
  ["a bare address", "pump https://a.example/pump", "Pumpe https://a.example/pump", PUMP],
  ["an address that starts with www", "pump www.pump.example/pump?a=pump。pump", "Pumpe www.pump.example/pump?a=pump。Pumpe", PUMP],
  ["an address with Chinese in it", "水泵 www.a.example/水泵/a，水泵 (www.a.example/水泵) **www.a.example/水泵**", "Pumpe www.a.example/水泵/a，Pumpe (www.a.example/水泵) **www.a.example/水泵**", { 水泵: "Pumpe" }],
  ["an e-mail address", "pump：pump.sales@example.com，pump example", "Pumpe：pump.sales@example.com，Pumpe Beispiel", { ...PUMP, example: "Beispiel" }],
  ["a picture", "![pump](https://a.example/pump.png)", "![Pumpe](https://a.example/pump.png)", PUMP],
  ["code in a line", "pump `pump x`", "Pumpe `pump x`", PUMP],
  ["a block of code", "```\npump x\n```\n\npump", "```\npump x\n```\n\nPumpe", PUMP],
  ["numbers and charts from the data", "pump {{v:pump}}\n\n{{chart:pump}}", "Pumpe {{v:pump}}\n\n{{chart:pump}}", PUMP],
  ["a source", "pump {{src: pump.xlsx}}", "Pumpe {{src: pump.xlsx}}", PUMP],
  ["a placeholder", "pump [[待补充：pump]]", "Pumpe [[待补充：pump]]", PUMP],
  ["the settings of a page", "---\ntitle: pump\ntheme: pump\n---\n\n# pump", "---\ntitle: Pumpe\ntheme: pump\n---\n\n# Pumpe", PUMP],
  ["a comment", "<!-- pump -->\n\npump", "<!-- pump -->\n\nPumpe", PUMP],
  ["a table", "| pump | 单价 |\n| --- | --- |\n| [pump](/pump) | 5 |", "| Pumpe | 单价 |\n| --- | --- |\n| [Pumpe](/pump) | 5 |", PUMP],
  ["the speaker notes", "# pump\n\n???\npump /pump", "# Pumpe\n\n???\nPumpe /Pumpe", PUMP],
  ["numbers", "pump 500 pcs US$1.20，10mm", "Pumpe 500 pcs US$1.20，10mm", PUMP],
  ["words with a number", "用 A4 纸 和 K-200", "用 A4-Papier 和 K-200 Serie", { "A4 纸": "A4-Papier", "K-200": "K-200 Serie" }],
  ["bold words", "**pump**和pump", "**Pumpe**和Pumpe", PUMP],
  ["a word in another case", "Pump pump PUMP", "Pump Pumpe PUMP", PUMP],
  ["Chinese words", "水泵很好，[水泵](https://a.example/水泵)", "Pumpe很好，[Pumpe](https://a.example/水泵)", { 水泵: "Pumpe" }],
  ["a word inside a longer one of the glossary", "水泵 和 泵", "Wasserpumpe 和 Pumpe", { 泵: "Pumpe", 水泵: "Wasserpumpe" }],
  ["a translation that has the word in it", "Thermos 500 ml", "Thermos Flasche 500 ml", { Thermos: "Thermos Flasche" }],
  ["a translation that begins with the word", "Ventil gut", "Ventile gut", { Ventil: "Ventile" }],
  ["a translation with another word in it", "阀 和 泵", "泵体 和 Pumpe", { 阀: "泵体", 泵: "Pumpe" }],
  ["a name that stays", "Trail Pump 和 Pump", "Trail Pump 和 Pumpe", { "Trail Pump": "", Pump: "Pumpe" }],
  ["a word with signs of a pattern in it", "C++ (neu) a.b axb", "Cpp a-b axb", { "C++ (neu)": "Cpp", "a.b": "a-b" }],
  ["no glossary", "---\ntheme: pump\n---\n\npump [pump](https://a.example/pump) `pump` www.pump.example", "---\ntheme: pump\n---\n\npump [pump](https://a.example/pump) `pump` www.pump.example", {}],
];
for (const [what, page, expected, terms] of PAGES) for (const [how, answer] of Object.entries(AI)) {
  test(`${what}, when the AI ${how}`, async () => {
    const { markdown, untranslated } = await translate(page, terms, answer(terms));
    assert.equal(markdown, expected);
    assert.deepEqual(untranslated, []);
  });
}

test("a word is not looked for inside a longer one", async () => {
  assert.equal((await translate("pumpkin pumps Kühlpump pump_a pump-a 泵pump泵 насосы насос", { ...PUMP, насос: "Pumpe" }, (t) => t)).markdown, "pumpkin pumps Kühlpump pump_a Pumpe-a 泵Pumpe泵 насосы Pumpe");
});

test("addresses are not sent to the AI", async () => {
  model.sent = [];
  await translate("见 www.pump.example/a，写信 7.pump+a@example.com", PUMP, (t) => t);
  const { messages } = JSON.parse(model.sent.at(-1)!) as { messages: { content: string }[] };
  assert.deepEqual(JSON.parse(messages.at(-1)!.content), { segments: [{ id: 0, text: "见 ⟦0⟧，写信 ⟦1⟧" }] });
});

test("a text that was not translated keeps its original, without the glossary's words", async () => {
  const { markdown, untranslated } = await translate("泵 500 件\n\n泵", { 泵: "Pumpe" }, (t) => t.replace(/⟦\d+⟧/, ""));
  assert.equal(markdown, "泵 500 件\n\nPumpe");
  assert.deepEqual(untranslated, [0]);
});

test("a name that stays is asked for, and what the AI makes of it is not put right", async () => {
  model.sent = [];
  assert.equal((await translate("Trail 很好", { Trail: "" }, (t) => t.replace("Trail", "Pfad"))).markdown, "Pfad 很好");
  assert.ok(model.sent.at(-1)!.includes("Trail → Trail"));
});
