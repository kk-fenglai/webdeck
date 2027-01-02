import test from "node:test";
import assert from "node:assert/strict";
import { buildDeck, type BuildOptions } from "./markdown";
import type { DeckChart, DeckData, DeckValue } from "./data";
import { readerData } from "./shown";
import { themeCss } from "./theme-css";

type Options<For> = Partial<Omit<Extract<BuildOptions, { for: For }>, "for" | "data">> & { data?: DeckData };
const build = (src: string, opts: Options<"studio"> = {}) => buildDeck(src, { themeCss, for: "studio", ...opts });
const buildForReaders = (src: string, { data, ...opts }: Options<"readers"> = {}) => buildDeck(src, { themeCss, for: "readers", data: data && readerData(data), ...opts });

function data(vals: Record<string, Partial<DeckValue>>, charts: Record<string, DeckChart> = {}): DeckData {
  const values: Record<string, DeckValue> = {};
  for (const [k, v] of Object.entries(vals)) values[k] = { key: k, label: k, value: 0, source: null, edited: null, ...v };
  return { values, charts };
}
const chart: DeckChart = {
  key: "c",
  type: "bar",
  title: "收入",
  categories: ["1月", "2月", "3月"],
  series: [
    { name: "A", valueKeys: ["a1", "a2", "a3"] },
    { name: "B", valueKeys: ["b1", "b2", "b3"] },
  ],
};
const chartData = () =>
  data({ a1: { value: 1 }, a2: { value: 2 }, a3: { value: 3 }, b1: { value: 4 }, b2: { value: 5 }, b3: { value: 6 } }, { c: chart });

test("value reference renders formatted value", () => {
  const { html } = build("# 增长 {{v:g}}", { data: data({ g: { value: 18, unit: "%" } }) });
  assert.match(html, /<span class="wd-v" data-key="g">18%<\/span>/);
});
test("unknown value key renders a todo chip, no braces left", () => {
  const { html } = build("# {{v:nope}}", { data: data({}) });
  assert.match(html, /class="wd-todo"[^>]*>缺少数据：nope/);
  assert.doesNotMatch(html, /\{\{v:/);
});
test("no data option leaves {{v:}} as todo too", () => {
  const { html } = build("# {{v:x}}\n\n{{chart:y}}");
  assert.match(html, /缺少数据：x/);
  assert.match(html, /缺少数据：y/);
  assert.doesNotMatch(html, /\{\{(v|chart):/);
});
test("chart line becomes a figure with one rect per bar", () => {
  const { html } = build("# t\n\n{{chart:c}}", { data: chartData() });
  assert.match(html, /<figure class="wd-chart"/);
  const [wide, phone] = html.split('<svg class="wd-phone"');
  for (const drawing of [wide, phone]) assert.equal((drawing.match(/<rect class="wd-bar"/g) ?? []).length, 6);
  assert.doesNotMatch(html, /<p>\s*<figure/);
});
test("unknown chart key renders a todo chip", () => {
  const { html } = build("# t\n\n{{chart:zzz}}", { data: chartData() });
  assert.match(html, /缺少数据：zzz/);
});
test("value inside inline code and code blocks is not replaced", () => {
  const { html } = build("# t\n\n`{{v:g}}` and {{v:g}}\n\n```\n{{v:g}}\n```", { data: data({ g: { value: 5 } }) });
  assert.match(html, /<code>\{\{v:g\}\}<\/code>/);
  assert.match(html, /<pre><code>\{\{v:g\}\}/);
  assert.equal((html.match(/class="wd-v"/g) ?? []).length, 1);
});
test("a published page says when it was published, and nothing else about the deck's data", () => {
  const { html } = buildForReaders("# x", { publishedAt: new Date("2026-12-22T06:19:46.123Z"), data: chartData() });
  assert.equal(html.match(/<script type="application\/json" id="webdeck-data">(.*?)<\/script>/)?.[1], '{"publishedAt":"2026-12-22T06:19:46.123Z"}');
  for (const make of [build, buildForReaders]) assert.doesNotMatch(make("# x", { data: chartData() }).html, /id="webdeck-data"/);
});
test("refs in speaker notes are replaced", () => {
  const { html } = build("# t\n\n???\n数字 {{v:g}} 缺 {{v:nope}}", { data: data({ g: { value: 7 } }) });
  assert.match(html, /<aside class="notes">[\s\S]*class="wd-v" data-key="g">7</);
  assert.doesNotMatch(html, /\{\{v:/);
});
test("existing chart ref outside a lone paragraph still renders the chart", () => {
  const { html } = build("# t\n\n{{chart:c}}\n{{chart:c}}\n\n- {{chart:c}}", { data: chartData() });
  assert.equal((html.match(/<figure class="wd-chart"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /缺少数据/);
});

test("fileNames option names chart sources instead of file ids", () => {
  const d = chartData();
  d.values.a1.source = { kind: "cell", fileId: "f-123", sheet: "S", cell: "B2" };
  const { html } = build("# t\n\n{{chart:c}}", { data: d, fileNames: { "f-123": "销售.xlsx" } });
  assert.match(html, /class="wd-src" title="销售\.xlsx"/);
  assert.doesNotMatch(html, /f-123/);
});

test("a value that could not be computed (value '') renders as missing, not an empty span", () => {
  const html = build("# 增长 {{v:g}}", { data: data({ g: { value: "", source: { kind: "derived", op: "pct_change", of: ["a", "b"] } } }) }).html;
  assert.match(html, /缺少数据：g/);
  assert.doesNotMatch(html, /class="wd-v" data-key="g"/);
});

test("buildDeck inlines only the chosen theme", () => {
  const { html } = build("# t", { meta: { theme: "signal" } });
  assert.ok(html.includes('[data-theme="signal"]'));
  assert.ok(!html.includes('[data-theme="monochrome"]'));
});

const EDITABLE = `---
title: Demo
---

<!-- .class: cover -->
# Proposal for **Acme**

Prepared by Lee

---

## About us

- Founded in [[To confirm: year]], exporting for [[To confirm: years]] years
- Annual capacity {{v:cap}} {{src: company-profile.pdf p.3}}
  - nested point
- Same
- Same

> A quote

1. First
2. Second

---

## Prices

| Item | Price |
| --- | ---: |
| Chair \`A\` | 12 |
| Desk |  |

{{chart:c}}

???
speaker note
`;
/** Every marked block of an editable build: its tag and the source text its range points at. */
function marks(src: string, html: string) {
  return [...html.matchAll(/<(\w+)[^>]* data-wd-at="(\d+):(\d+)"/g)].map((m) => [m[1], src.slice(+m[2], +m[3])]);
}

test("editable build locates every block of text in the source", () => {
  const { html } = build(EDITABLE, { editable: true, data: { ...chartData(), values: { ...chartData().values, ...data({ cap: { value: 5 } }).values } } });
  assert.deepEqual(marks(EDITABLE, html), [
    ["h1", "Proposal for **Acme**"],
    ["p", "Prepared by Lee"],
    ["h2", "About us"],
    ["span", "Founded in [[To confirm: year]], exporting for [[To confirm: years]] years"],
    ["span", "Annual capacity {{v:cap}} {{src: company-profile.pdf p.3}}"],
    ["span", "nested point"],
    ["span", "Same"],
    ["span", "Same"],
    ["p", "A quote"],
    ["span", "First"],
    ["span", "Second"],
    ["h2", "Prices"],
    ["th", "Item"],
    ["th", "Price"],
    ["td", "Chair `A`"],
    ["td", "12"],
    ["td", "Desk"],
    ["td", ""],
  ]);
  const ranges = [...html.matchAll(/data-wd-at="(\d+):(\d+)"/g)].map((m) => [+m[1], +m[2]]);
  ranges.forEach(([start, end], i) => assert.ok(start <= end && (i === 0 || ranges[i - 1][1] <= start), `range ${i} follows the one before`));
  assert.match(html, /<figure class="wd-chart/, "a chart paragraph still becomes a chart");
});
test("editable build keeps the source of each inline mark", () => {
  const { html } = build(EDITABLE, { editable: true, data: data({ cap: { value: 5 } }) });
  const raws = [...html.matchAll(/data-wd-raw="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(raws, ["[[To confirm: year]]", "[[To confirm: years]]", "{{v:cap}}", "{{src: company-profile.pdf p.3}}", "{{chart:c}}"].slice(0, 4));
});
test("editable build shows the same content as the published one", () => {
  const text = (html: string) => html.slice(html.indexOf("<main")).replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
  const opts = { data: { ...chartData(), values: { ...chartData().values, ...data({ cap: { value: 5 } }).values } } };
  const published = build(EDITABLE, opts).html;
  assert.equal(text(build(EDITABLE, { ...opts, editable: true }).html), text(published));
  assert.doesNotMatch(published, /data-wd-(at|raw)/);
});
test("a block whose text is not verbatim in the source is left unmarked", () => {
  const src = "- wrapped\n  line\n- plain\n\nWindows\r\n\r\nline";
  assert.deepEqual(marks(src, build(src, { editable: true }).html), []);
  const lf = "- wrapped\n  line\n- plain";
  assert.deepEqual(marks(lf, build(lf, { editable: true }).html), [["span", "plain"]]);
});

test("a unit the slide repeats after a value shows once, also past bold and in an editable build", () => {
  const values = data({ moq: { value: 30, unit: "个" }, lead: { value: 40, unit: "天" } });
  const src = "- 起订 **{{v:moq}}** 个\n- 下单后 {{v:lead}} 天交货 &hearts;\n- {{v:moq}} 个性化方案";
  for (const editable of [false, true]) {
    const text = build(src, { data: values, editable }).html.match(/<ul>[\s\S]*<\/ul>/)![0].replace(/<[^>]+>/g, "");
    assert.deepEqual(text.trim().split("\n").map((l) => l.trim()), ["起订 30个", "下单后 40天交货 &hearts;", "30个 个性化方案"]);
  }
});

test("the renderer's own words follow the page's language, English for any but Chinese", () => {
  const src = "{{v:gone}} {{chart:gone}}\n\n{{chart:c}}\n\n[[待补充：price]] [[待补充]]";
  const d = data({ a: { value: 1, source: { kind: "card", cardId: "id", field: "moq" } }, b: { value: 2, source: { kind: "cell", fileId: "f", sheet: "s", cell: "A1" } } });
  d.charts.c = { key: "c", type: "bar", categories: ["1", "2", "3"], series: [{ name: "A", valueKeys: ["a", "b", "nope"] }] };
  const page = (lang: string) => {
    const r = build(src, { data: d, fileNames: {}, meta: { lang } });
    return { main: r.html.slice(r.html.indexOf("<main"), r.html.indexOf("</main>")), titles: r.slideTitles };
  };
  for (const lang of ["en", "de"]) {
    const { main, titles } = page(lang);
    assert.doesNotMatch(main, /\p{Script=Han}/u, lang);
    for (const words of ["Missing data: gone", "Missing data: nope", "Knowledge base", "File deleted", "To confirm: price"]) assert.ok(main.includes(words), `${lang}: ${words}`);
    assert.deepEqual(titles, ["Slide 1"]);
  }
  const zh = page("zh-CN");
  for (const words of ["缺少数据：gone", "知识库", "文件已删除", "待补充：price", "未在知识库中找到"]) assert.ok(zh.main.includes(words), words);
  assert.deepEqual(zh.titles, ["第 1 页"]);
});

test("missing data goes by its name; without one the studio shows the key and readers only that data is missing", () => {
  const d = data({ cost_price: { value: "", label: "Unit cost" }, code: { value: "" }, local: { value: "", label: "成本价" } });
  const said = (key: string, lang: string, make: typeof build | typeof buildForReaders = build) => make(`{{v:${key}}}`, { data: d, meta: { lang } }).html.match(/<span class="wd-todo"[^>]*>([^<]*)/)![1];
  assert.deepEqual(["cost_price", "code", "gone", "local"].map((k) => said(k, "en")), ["Missing data: Unit cost", "Missing data: code", "Missing data: gone", "Missing data: 成本价"]);
  assert.deepEqual(["cost_price", "code", "gone", "local"].map((k) => said(k, "en", buildForReaders)), ["Missing data: Unit cost", "Missing data", "Missing data", "Missing data"]);
  assert.deepEqual(["code", "local"].map((k) => said(k, "zh-CN", buildForReaders)), ["缺少数据", "缺少数据：成本价"]);
});

test("a page for readers cannot be built from the deck's own data", () => {
  const d = data({ a: { value: 1 } });
  // @ts-expect-error only readerData makes what such a page takes
  const opts: BuildOptions = { for: "readers", data: d, themeCss };
  assert.equal(opts.for, "readers");
});

test("comments stay in the studio preview and leave the published page; layout instructions work in both", () => {
  const src = "<!-- .class: split -->\n<!-- steps -->\n## T <!-- a -->\n\n<!-- b\n### no\n-->\n\n### L\n\n- one <!-- c -->\n\n### R\n\ntext\n\n???\nnote <!-- d -->";
  const studio = build(src, { editable: true }).html;
  const published = buildForReaders(src).html;
  for (const c of "abcd") assert.ok(studio.includes(`<!-- ${c}`), c);
  const main = published.slice(published.indexOf("<main"), published.indexOf("</main>"));
  assert.doesNotMatch(main, /<!--/);
  for (const html of [studio, main]) assert.match(html, /<section class="slide split"[\s\S]*<li class="wd-step">/);
  assert.match(main, /<h2>T <\/h2>[\s\S]*<li class="wd-step">one <\/li>[\s\S]*<h3>R<\/h3>[\s\S]*<aside class="notes"><p>note <\/p>/);
});

test("a layout instruction written as code is text, and one after the code still counts", () => {
  for (const code of ["```html\n<!-- .class: center -->\n```", "```\n```\n\n~~~\n<!-- .class: center -->\n~~~", "`<!-- .class: center -->`", "```x``` `<!-- .class: center -->`", "```\r\n<!-- .class: center -->\r\n```\r\n"]) {
    const { html } = buildForReaders(`${code}\n\n<!-- .class: cover -->\n# T`);
    assert.match(html, /<section class="slide cover"/, code);
    assert.match(html, /&lt;!-- \.class: center --&gt;/, code);
  }
  assert.match(build("a ` tick\n<!-- .class: cover -->\nb ` tick").html, /class="slide cover"/);
});

test("empty {{}} never enters rendered slides (including inside [[待补充：…]]), while code keeps it", () => {
  const src = "## 配置\n\n- [[待补充：{{}}工位与设备的对应关系、处理风量]]\n- 说明 {{}} 和 {{ }} 文本\n- 代码 `{{}}`\n\n```\n{{}}\n```";
  for (const html of [build(src).html, buildForReaders(src).html]) {
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    assert.match(main, /<span class="wd-todo"[^>]*>待补充：工位与设备的对应关系、处理风量<\/span>/);
    assert.match(main, /<code>\{\{\}\}<\/code>/);
    assert.doesNotMatch(main.replace(/<(?:pre|code)[\s\S]*?<\/(?:pre|code)>/g, ""), /\{\{\s*\}\}/);
  }
});
