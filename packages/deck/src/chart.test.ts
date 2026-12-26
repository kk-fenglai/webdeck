import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { renderChart as render } from "./chart";
import type { DeckChart, DeckValue } from "./data";
import { studioData } from "./shown";
import { wordsFor } from "./words";

/** The chart as the studio shows it. */
const renderChart = (chart: DeckChart, values: Record<string, DeckValue>, fileNames?: Record<string, string>) => {
  const d = studioData({ values, charts: { c: chart } }, wordsFor(), fileNames);
  return render(d.charts.c, d.values, wordsFor(), chart.key);
};
/** The wide drawing alone; a chart that fits a phone carries a second one after it. */
const renderWide = (...args: Parameters<typeof renderChart>) => renderChart(...args).replace(/<svg class="wd-phone"[^]*?<\/svg>/, "");
const phoneOf = (html: string) => html.match(/<svg class="wd-phone"[^]*?<\/svg>/)?.[0];

const v = (key: string, value: number | string, extra: Partial<DeckValue> = {}): DeckValue => ({ key, label: key, value, source: null, edited: null, ...extra });
const values = {
  a1: v("a1", 50, { source: { kind: "cell", fileId: "sales.xlsx", sheet: "S", cell: "A1" } }),
  a2: v("a2", 100, { source: { kind: "cell", fileId: "sales.xlsx", sheet: "S", cell: "A2" } }),
  b1: v("b1", 25, { unit: "%", source: { kind: "quote", fileId: "memo.pdf", page: 1, quote: "q" } }),
  b2: v("b2", 75, { source: { kind: "derived", op: "sum", of: ["a1", "b1"] } }),
};
const base: DeckChart = {
  key: "c",
  type: "bar",
  title: "T",
  categories: ["x", "y"],
  series: [
    { name: "A", valueKeys: ["a1", "a2"] },
    { name: "B", valueKeys: ["b1", "b2"] },
  ],
};

test("bar heights scale to the max value", () => {
  const html = renderWide(base, values);
  const h = [...html.matchAll(/<rect class="wd-bar"[^>]* height="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.equal(h.length, 4);
  assert.equal(h[1], Math.max(...h));
  assert.ok(Math.abs(h[0] - h[1] / 2) < 0.2);
});
test("line chart emits one <polyline> per series", () => {
  const html = renderWide({ ...base, type: "line" }, values);
  assert.equal((html.match(/<polyline/g) ?? []).length, 2);
});
test("table type renders <table> with formatted values", () => {
  const html = renderWide({ ...base, type: "table" }, values);
  assert.match(html, /<table/);
  assert.match(html, /<td>25%<\/td>/);
  assert.match(html, /<td>100<\/td>/);
  assert.doesNotMatch(html, /<svg/);
});
test("source caption lists distinct source files via .wd-src", () => {
  const html = renderWide(base, values, { "sales.xlsx": "sales.xlsx", "memo.pdf": "memo.pdf" });
  assert.equal((html.match(/class="wd-src"/g) ?? []).length, 2);
  assert.match(html, /title="sales\.xlsx"/);
  assert.match(html, /title="memo\.pdf"/);
});
test("svg uses var(--wd-chart-N) for series colours and has viewBox, no fixed width", () => {
  const html = renderWide(base, values);
  assert.match(html, /viewBox="0 0 640 300"/);
  assert.match(html, /width="100%"/);
  assert.match(html, /var\(--wd-chart-1\)/);
  assert.match(html, /var\(--wd-chart-2\)/);
  assert.doesNotMatch(html, /<svg[^>]* width="\d+"/);
});
test("missing valueKey is skipped and flagged in the caption", () => {
  const html = renderWide({ ...base, series: [{ name: "A", valueKeys: ["a1", "gone"] }] }, values);
  assert.equal((html.match(/<rect class="wd-bar"/g) ?? []).length, 1);
  assert.match(html, /<figcaption>[^]*class="wd-todo">缺少数据：gone</);
  const line = renderWide({ ...base, type: "line", series: [{ name: "A", valueKeys: ["a1", "gone"] }] }, values);
  assert.match(line, /points="[\d.]+,[\d.]+"/);
  assert.match(line, /缺少数据：gone/);
});

test("source caption shows file names from the map, 文件已删除 for unknown ids", () => {
  const html = renderWide(base, values, { "sales.xlsx-id": "x", "sales.xlsx": "销售数据.xlsx" });
  assert.match(html, /<span class="wd-src" title="销售数据\.xlsx">销售数据\.xlsx<\/span>/);
  assert.match(html, /<span class="wd-src" title="文件已删除">文件已删除<\/span>/);
  assert.doesNotMatch(html, /memo\.pdf/);
  const gone = renderWide(base, values, {});
  assert.equal((gone.match(/class="wd-src"/g) ?? []).length, 1, "two deleted files collapse into one caption");
});

test("source caption names the file a product card was read from, or the card when a person typed it", () => {
  const from = (extra: object) => ({ source: { kind: "card" as const, cardId: "secret-id", field: "moq", card: "K-200 封边机", ...extra } });
  const html = renderWide({ ...base, series: [{ name: "A", valueKeys: ["a1", "a2"] }] }, { a1: v("a1", 5, from({ file: "目录.pdf", page: 3 })), a2: v("a2", 6, from({})) }, {});
  assert.deepEqual([...html.matchAll(/class="wd-src" title="([^"]+)"/g)].map((m) => m[1]), ["目录.pdf", "K-200 封边机"]);
  assert.doesNotMatch(html, /secret-id/);
});

test("without file names a chart keeps its title and missing marks and does not say where its numbers come from", () => {
  const card = v("a1", 5, { source: { kind: "card", cardId: "secret-id", field: "moq", card: "K-200 封边机", file: "目录.pdf" } });
  const caption = (chart: Partial<DeckChart>) => renderChart({ ...base, ...chart }, { ...values, a1: card }).match(/<figcaption>.*<\/figcaption>/)?.[0];
  const gone = [{ name: "A", valueKeys: ["a1", "gone"] }];
  assert.equal(caption({}), "<figcaption>T</figcaption>");
  assert.equal(caption({ series: gone }), '<figcaption>T <span class="wd-todo">缺少数据：gone</span></figcaption>');
  assert.equal(caption({ title: undefined, series: gone }), '<figcaption><span class="wd-todo">缺少数据：gone</span></figcaption>');
  assert.equal(caption({ title: undefined }), undefined);
});

const rects = (html: string) => [...html.matchAll(/<rect class="wd-bar"[^>]* y="([\d.-]+)" width="[\d.]+" height="([\d.]+)"/g)].map((m) => ({ y: Number(m[1]), h: Number(m[2]) }));
const axisY = (html: string) => Number(html.match(/<line x1="[\d.]+" y1="([\d.]+)"/)![1]);

test("an uncomputable value (value '') draws no bar or point and is listed as missing", () => {
  const vals = { ...values, b1: v("b1", "", { source: { kind: "derived", op: "ratio", of: ["a1", "z"] } }) };
  const bar = renderWide(base, vals);
  assert.equal(rects(bar).length, 3);
  assert.match(bar, /缺少数据：b1/);
  const line = renderWide({ ...base, type: "line" }, vals);
  assert.equal([...line.matchAll(/<circle /g)].length, 3);
  assert.match(line, /缺少数据：b1/);
});

test("negative values are drawn below a zero baseline", () => {
  const vals = { p: v("p", 100), n: v("n", -50) };
  const chart: DeckChart = { key: "c", type: "bar", categories: ["x", "y"], series: [{ name: "A", valueKeys: ["p", "n"] }] };
  const bar = renderWide(chart, vals);
  const [pos, neg] = rects(bar);
  const zero = axisY(bar);
  assert.ok(Math.abs(pos.y + pos.h - zero) < 0.2, "positive bar ends at the baseline");
  assert.ok(Math.abs(neg.y - zero) < 0.2, "negative bar starts at the baseline");
  assert.ok(Math.abs(neg.h - pos.h / 2) < 0.2);
  assert.match(bar, />-50</);
  const line = renderWide({ ...chart, type: "line" }, vals);
  const cy = [...line.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)"/g)].map((m) => Number(m[1]));
  const lineZero = axisY(line);
  assert.ok(cy[0] < lineZero && cy[1] > lineZero);
});

test("with no negative values the zero baseline stays at the bottom, even when all values are zero or missing", () => {
  const chart: DeckChart = { key: "c", type: "bar", categories: ["x", "y"], series: [{ name: "A", valueKeys: ["p", "q"] }] };
  const bottom = 300 - 40;
  for (const vals of [{ p: v("p", 0), q: v("q", 0) }, { p: v("p", ""), q: v("q", "") }]) {
    for (const type of ["bar", "line"] as const) {
      const html = renderWide({ ...chart, type }, vals);
      assert.ok(Math.abs(axisY(html) - bottom) < 0.2, `${type} baseline at plot bottom`);
    }
  }
});

test("the value label of a negative bar sits above the category labels", () => {
  const vals = { p: v("p", 100), n: v("n", -50) };
  const chart: DeckChart = { key: "c", type: "bar", categories: ["x", "y"], series: [{ name: "A", valueKeys: ["p", "n"] }] };
  const html = renderWide(chart, vals);
  const label = Number(html.match(/<text x="[\d.]+" y="([\d.]+)" font-size="11" text-anchor="middle"[^>]*>-50</)![1]);
  const cat = Number(html.match(/<text x="[\d.]+" y="([\d.]+)" font-size="12" text-anchor="middle"[^>]*>y</)![1]);
  const [, neg] = rects(html);
  assert.ok(label > neg.y + neg.h, "label is below the bar end");
  assert.ok(label + 4 < cat - 12 + 2 || label < cat - 12, `label ${label} clears category label ${cat}`);
});

const market = (names: string[], type: "bar" | "line" = "bar", unit = "%"): [DeckChart, Record<string, DeckValue>] => [
  { key: "m", type, title: "Market share", categories: names, series: [{ name: "Share", valueKeys: names.map((_, i) => `m${i}`) }] },
  Object.fromEntries(names.map((_, i) => [`m${i}`, v(`m${i}`, 40 - i * 4, { unit })])),
];

test("a chart with few categories carries a phone drawing with every category and value at 12 units in 320", () => {
  const html = renderChart(...market(["Germany", "France", "Netherlands", "Other markets"]));
  assert.match(html, /<figure class="wd-chart" data-key="m" data-phone>/);
  const phone = phoneOf(html)!;
  assert.match(phone, /viewBox="0 0 320 /);
  assert.deepEqual([...new Set([...phone.matchAll(/font-size="(\d+)"/g)].map((m) => m[1]))], ["12"]);
  const texts = [...phone.matchAll(/<text [^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(texts, ["Germany", "France", "Netherlands", "Other", "markets", "40%", "36%", "32%", "28%"]);
  assert.equal((phone.match(/class="wd-bar"/g) ?? []).length, 4);
});

test("a chart whose labels cannot fit a phone keeps only the wide drawing", () => {
  const countries = ["Germany", "France", "Netherlands", "Belgium", "Austria", "Switzerland", "Denmark", "Sweden"];
  for (const type of ["bar", "line"] as const) {
    const html = renderChart(...market(countries, type));
    assert.equal(phoneOf(html), undefined);
    assert.doesNotMatch(html, /data-phone/);
  }
  assert.ok(phoneOf(renderChart(...market(countries.map((_, i) => `${i + 1}月`)))), "eight short categories fit");
  assert.equal(phoneOf(renderChart(...market(["a", "b", "c", "d"], "bar", "thousand pieces"))), undefined, "values too long for their bars");
});

test("the phone drawing keeps the legend inside its width, wrapping it onto more lines", () => {
  const names = ["Trail500 thermos", "Office350 mug", "Accessories and spare parts"];
  const chart: DeckChart = { key: "c", type: "line", categories: ["2024", "2025"], series: names.map((name) => ({ name, valueKeys: ["a1", "a2"] })) };
  const rows = [...phoneOf(renderChart(chart, values))!.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*><tspan/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(rows.length, 3);
  assert.equal(rows[2][0], 4, "the third name starts a new line");
  assert.ok(rows[2][1] > rows[0][1]);
});

test("the axis writes its end the way the value is written", () => {
  const top = (unit?: string) => renderChart({ ...base, categories: ["x"], series: [{ name: "A", valueKeys: ["a"] }] }, { a: { ...v("a", 2000), unit } }).match(/font-size="11" text-anchor="end"[^>]*>([^<]*)</)?.[1];
  assert.equal(top("pcs"), "2,000");
  assert.equal(top("年"), "2000");
});

type Series = { name: string; values: number[] };
type Sample = { name: string; unit?: string; categories: string[]; series: Series[]; shown?: string[]; axis?: string[] };
const FIXTURES = new URL("../../../examples/fixtures/", import.meta.url);
const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, FIXTURES), "utf8"));
const { numbers, shapes } = readJson("numbers/charts.json") as { numbers: (Pick<Sample, "name" | "unit" | "shown" | "axis"> & { values: number[] })[]; shapes: Sample[] };
const samples: Sample[] = [...numbers.map((n) => ({ ...n, categories: ["一月", "二月", "三月"], series: [{ name: "Sales", values: n.values }] })), ...shapes];
const draw = ({ unit, categories, series }: Sample, type: "bar" | "line") => {
  const vals: Record<string, DeckValue> = {};
  return renderChart({ key: "c", type, categories, series: series.map((s, k) => ({ name: s.name, valueKeys: s.values.map((n, i) => { const key = `${k}_${i}`; vals[key] = v(key, n, { unit }); return key; }) })) }, vals);
};

/** The widest each kind of character came out in any theme, as scripts/verify-charts.mjs measured it. For letters and spaces, the average over a long name in the widest font. */
const WIDEST: [RegExp, number][] = [[/[0-9]/, 0.75], [/[,.]/, 0.333], [/-/, 0.636], [/%/, 0.95], [/[\u2e80-\uffef■]/, 1.01], [/./, 0.56]];
const drawnWidth = (text: string, size: number) => size * [...text].reduce((sum, c) => sum + WIDEST.find(([like]) => like.test(c))![1], 0);

/** The texts of every drawing in `html` that reach past its edges. */
function cutTexts(html: string): string[] {
  return [...html.matchAll(/<svg[^>]*viewBox="0 0 (\d+) (\d+)"[^>]*>([^]*?)<\/svg>/g)].flatMap(([, w, h, body]) =>
    [...body.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" font-size="(\d+)"(?: text-anchor="(\w+)")?[^>]*>([^]*?)<\/text>/g)].flatMap(([, x, y, size, anchor, inner]) => {
      const text = inner.replace(/<[^>]*>/g, "");
      const width = drawnWidth(text, Number(size));
      const left = Number(x) - (anchor === "end" ? width : anchor === "middle" ? width / 2 : 0);
      const past = Math.max(-left, left + width - Number(w), 0.8 * Number(size) - Number(y), Number(y) + 0.25 * Number(size) - Number(h));
      return past > 0 ? [`"${text}" by ${past.toFixed(1)} of ${w}×${h}`] : [];
    }));
}

test("no text of any sample chart is cut off by the edge of its drawing", () => {
  for (const s of samples) for (const type of ["bar", "line"] as const) assert.deepEqual(cutTexts(draw(s, type)), [], `${s.name}, ${type}`);
  for (const file of readdirSync(FIXTURES).filter((f) => f.endsWith(".data.json"))) {
    const data = studioData(readJson(file), wordsFor());
    for (const [key, chart] of Object.entries(data.charts)) assert.deepEqual(cutTexts(render(chart, data.values, wordsFor(), key)), [], `${file}, ${key}`);
  }
});

test("the axis and the bars say each sample number in full", () => {
  const texts = (html: string, anchor: string) => [...html.matchAll(new RegExp(`text-anchor="${anchor}"[^>]*>([^<]*)<`, "g"))].map((m) => m[1]);
  const wideOf = (s: Sample, type: "bar" | "line") => draw(s, type).replace(/<svg class="wd-phone"[^]*?<\/svg>/, "");
  for (const s of samples.filter((s) => s.axis)) {
    for (const type of ["bar", "line"] as const) assert.deepEqual(texts(wideOf(s, type), "end"), s.axis, `${s.name}, ${type}`);
    assert.deepEqual(texts(wideOf(s, "bar"), "middle").slice(-3), s.shown, s.name);
  }
});

test("charts of short numbers keep the same plot, and the longest numbers leave most of the drawing to it", () => {
  const plotLeft = (name: string) => Number(draw(samples.find((s) => s.name === name)!, "line").match(/<line x1="([\d.]+)"/)![1]);
  assert.equal(plotLeft("two digits"), 48);
  assert.equal(plotLeft("percent"), 48);
  assert.ok(plotLeft("the longest whole number a cell keeps exactly") < 640 / 3);
});

/** The dashes of the lines of a drawing, and those of the samples in its legend. */
const dashesOf = (svg: string) => (["polyline", "line"] as const).map((tag) => [...svg.matchAll(new RegExp(`<${tag} [^>]*style="stroke:(var\\(--wd-chart-\\d\\))"[^>]*>`, "g"))].map(([all, colour]) => `${colour} ${/stroke-dasharray="([^"]+)"/.exec(all)?.[1] ?? "solid"}`));
const drawings = (html: string) => [...html.matchAll(/<svg[^]*?<\/svg>/g)].map(([svg]) => svg);
const regions = (names: string[], type: "bar" | "line" = "line"): [DeckChart, Record<string, DeckValue>] => [
  { key: "r", type, categories: ["2026", "2027"], series: names.map((name, i) => ({ name, valueKeys: [`r${i}`, `s${i}`] })) },
  Object.fromEntries(names.flatMap((_, i) => [[`r${i}`, v(`r${i}`, i * 9 + 9)], [`s${i}`, v(`s${i}`, 40 - i * 9)]])),
];
const drawDashed = (...[chart, vals]: ReturnType<typeof regions>) => { const d = studioData({ values: vals, charts: { c: chart } }, wordsFor()); return render(d.charts.c, d.values, wordsFor(), undefined, true); };

test("with dashed lines each of four is drawn in its own way, and the legend shows the same", () => {
  const all = drawings(drawDashed(...regions(["North", "South", "East", "West"])));
  assert.equal(all.length, 2, "one drawing for phones too");
  for (const svg of all) {
    const [lines, samples] = dashesOf(svg);
    assert.equal(new Set(lines.map((l) => l.split(") ")[1])).size, 4, lines.join(", "));
    assert.deepEqual(samples, lines);
    assert.ok(!svg.includes("■"));
  }
});

test("without dashed lines, and in every bar chart, the legend keeps its squares and nothing is dashed", () => {
  const plain = regions(["North", "South", "East", "West"]), bars = regions(["North", "South", "East", "West"], "bar");
  for (const html of [renderChart(...plain), drawDashed(...bars)]) { assert.ok(!/stroke-dasharray|<line [^>]*--wd-chart/.test(html)); assert.ok(html.includes("■")); }
  const d = studioData({ values: bars[1], charts: { c: bars[0] } }, wordsFor());
  assert.equal(drawDashed(...bars), render(d.charts.c, d.values, wordsFor()));
});

test("a dashed legend of long names stays in its drawing, and a phone keeps its own", () => {
  for (const names of [["North America and Canada", "Southern Europe", "East Asia", "West"], ["Accessories and spare parts for thermos", "B"], ["北美洲和加拿大的全部经销商客户以及代理", "欧洲"]]) {
    const chart = regions(names), html = drawDashed(...chart), squares = renderChart(...chart);
    assert.equal(drawings(html).length, drawings(squares).length, names[0]);
    assert.deepEqual(cutTexts(html), [], names[0]);
    for (const svg of drawings(html)) {
      const texts = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)"[^>]*--wd-chart[^>]*><text x="([\d.]+)" y="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
      assert.equal(texts.length, names.length);
      for (const [x1, y1, x2, x, y] of texts) assert.ok(y === y1 + 4 ? x > x2 : x === x1 && y === y1 + 22, `${names[0]}: ${[x1, y1, x2, x, y]}`);
    }
  }
  const [chart, vals] = regions(["Accessories and spare parts for thermos", "B"]);
  assert.match(phoneOf(drawDashed(chart, vals))!, /<text x="4\.0" y="\d+"[^>]*>Accessories/, "below its sample, for want of room beside it");
});
