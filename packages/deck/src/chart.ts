// Build-time SVG charts for report decks. Browser-safe, no dependencies.
import { formatNumber, formatValue, isMissing, type DeckChart, type DeckValue } from "./data";
import { wordsFor, type Words } from "./words";

const esc = (s: unknown) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

/** One drawing of a chart: its size in SVG units and where the text goes. */
type Layout = {
  w: number;
  h: number;
  pad: { l: number; r: number; t: number; b: number };
  /** Share of a category's width that its bars take. */
  group: number;
  valueSize: number;
  /** Max and min beside the axis. */
  ticks: boolean;
  /** Lines of text for each category. */
  labels: string[][];
  legend: { x: number; y: number }[];
};

const wide = (chart: DeckChart): Layout => ({
  w: 640, h: 300, pad: { l: 48, r: 16, t: 16, b: 40 }, group: 0.7, valueSize: 11, ticks: true,
  labels: chart.categories.map((c) => [c]),
  legend: chart.series.map((_, i) => ({ x: 48 + i * 120, y: 294 })),
});

const FULL_WIDTH = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
/** Estimated width of 12-unit text, slightly generous: there is no font to measure with at build time. */
const textWidth = (s: string) =>
  12 * [...s].reduce((sum, c) => sum + (FULL_WIDTH.test(c) ? 1 : /[\s.,:;'|!()iIjlt-]/.test(c) ? 0.36 : /[rf]/.test(c) ? 0.42 : /[A-Zmw%@&]/.test(c) ? 0.74 : /\d/.test(c) ? 0.64 : 0.57), 0);

/** `label` on at most two lines of `max` units, or null when it does not fit. */
function wrapLabel(label: string, max: number): string[] | null {
  const lines = [""];
  for (const part of label.match(/[^\s\u2e80-\ua4cf]+\s*|[\u2e80-\ua4cf]\s*|\s+/g) ?? []) {
    const last = lines[lines.length - 1];
    if (last && textWidth((last + part).trim()) > max) lines.push(part); else lines[lines.length - 1] = last + part;
  }
  const out = lines.map((l) => l.trim());
  return out.length <= 2 && out.every((l) => textWidth(l) <= max) ? out : null;
}

/**
 * The drawing for phones, about as many units wide as a phone's text column has pixels, so text keeps its size.
 * Null when the labels do not fit; the wide drawing then scrolls sideways.
 */
function narrow(chart: DeckChart, values: Record<string, DeckValue>): Layout | null {
  const w = 320;
  const nums = plotted(chart, values);
  const bars = chart.type === "bar";
  const { max, min } = scale([...nums.values()], wide(chart));
  // every bar carries its value, so only a line needs the axis numbers
  const l = bars ? 4 : Math.ceil(Math.max(...[max, min].map((n) => textWidth(axisNumber(chart, values, n))))) + 8;
  const step = (w - l - 4) / Math.max(chart.categories.length, 1);
  const group = 0.9;
  const labels = chart.categories.map((c) => wrapLabel(c, step - 4));
  if (labels.some((x) => !x)) return null;
  const valueRoom = chart.series.length > 1 ? (step * group) / chart.series.length : step - 2;
  if (bars && [...nums.keys()].some((k) => textWidth(formatValue(values[k])) > valueRoom)) return null;

  const legend: Layout["legend"] = [];
  const lines = Math.max(1, ...labels.map((x) => x!.length));
  const plotBottom = 216;
  let x = 4;
  let y = plotBottom + 16 + lines * 14 + 8;
  if (chart.series.length > 1) for (const s of chart.series) {
    const width = textWidth(`■ ${s.name}`) + 4;
    if (width > w - 8) return null;
    if (x + width > w) { x = 4; y += 18; }
    legend.push({ x, y });
    x += width + 12;
  }
  const h = legend.length ? y + 6 : plotBottom + 8 + lines * 14;
  return { w, h, pad: { l, r: 4, t: 20, b: h - plotBottom }, group: chart.series.length > 1 ? group : 0.7, valueSize: 12, ticks: !bars, labels: labels as string[][], legend };
}

const color = (i: number) => `var(--wd-chart-${(i % 4) + 1})`;

/** An end of the axis as text. It is one of the values, whose unit tells a year from a quantity. */
const axisNumber = (chart: DeckChart, values: Record<string, DeckValue>, n: number) =>
  formatNumber(n, chart.series.flatMap((s) => s.valueKeys).map((k) => values[k]).find((v) => v?.value === n)?.unit);

/** The numbers a chart can plot, keyed by value key; missing and non-numeric values are left out. */
function plotted(chart: DeckChart, values: Record<string, DeckValue>): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of chart.series) for (const k of s.valueKeys) {
    const v = values[k];
    if (v && !isMissing(v) && typeof v.value === "number") out.set(k, v.value);
  }
  return out;
}

/**
 * Vertical scale with the axis at zero: max ≥ 0 ≥ min, so negative values go below the baseline.
 * With negative values the plot gives up NEG_RESERVE at the bottom so their value labels clear the category labels.
 */
const NEG_RESERVE = 18;
function scale(nums: number[], { h, pad }: Layout) {
  const max = Math.max(0, ...nums);
  const min = Math.min(0, ...nums);
  const top = max === 0 && min === 0 ? 1 : max; // nothing to plot above zero: keep the baseline at the bottom
  const bottom = h - pad.b - (min < 0 ? NEG_RESERVE : 0);
  const span = top - min;
  const y = (n: number) => pad.t + ((top - n) / span) * (bottom - pad.t);
  return { max: top, min, y, bottom };
}

/** The names of the files, or of the product cards typed by hand, that the chart's numbers come from. */
function sourceNames(chart: DeckChart, values: Record<string, DeckValue>, w: Words, fileNames: Record<string, string>): string[] {
  const names = new Set<string>();
  const seen = new Set<string>();
  const walk = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const src = values[key]?.source;
    if (!src) return;
    if (src.kind === "derived") src.of.forEach(walk);
    else if (src.kind === "card") names.add(src.file ?? src.card ?? w.knowledge);
    else names.add(fileNames[src.fileId] ?? w.fileDeleted);
  };
  chart.series.forEach((s) => s.valueKeys.forEach(walk));
  return [...names];
}

function legend(chart: DeckChart, at: Layout["legend"]): string {
  if (chart.series.length < 2) return "";
  return chart.series
    .map((s, i) => `<text x="${at[i].x}" y="${at[i].y}" font-size="12" fill="currentColor"><tspan style="fill:${color(i)}">■</tspan> ${esc(s.name)}</text>`)
    .join("");
}

const stepOf = (chart: DeckChart, { w, pad }: Layout) => (w - pad.l - pad.r) / Math.max(chart.categories.length, 1);

function axes(chart: DeckChart, sc: ReturnType<typeof scale>, values: Record<string, DeckValue>, at: Layout): string {
  const { w, h, pad } = at;
  const step = stepOf(chart, at);
  const labels = at.labels
    .flatMap((lines, i) => lines.map((line, k) => `<text x="${(pad.l + step * (i + 0.5)).toFixed(1)}" y="${h - pad.b + 16 + k * 14}" font-size="12" text-anchor="middle" fill="currentColor">${esc(line)}</text>`))
    .join("");
  const zero = sc.y(0).toFixed(1);
  const base = `<line x1="${pad.l}" y1="${zero}" x2="${w - pad.r}" y2="${zero}" stroke="currentColor" stroke-opacity="0.4"/>`;
  const tick = (n: number, y: number) => `<text x="${pad.l - 6}" y="${y.toFixed(1)}" font-size="${at.valueSize}" text-anchor="end" fill="currentColor">${esc(axisNumber(chart, values, n))}</text>`;
  const top = at.ticks ? tick(sc.max, pad.t + 4) : "";
  const bottom = at.ticks && sc.min < 0 ? tick(sc.min, sc.bottom) : "";
  return base + top + bottom + labels;
}

function barSvg(chart: DeckChart, values: Record<string, DeckValue>, at: Layout): string {
  const nums = plotted(chart, values);
  const sc = scale([...nums.values()], at);
  const zero = sc.y(0);
  const step = stepOf(chart, at);
  const groupW = step * at.group;
  const barW = groupW / Math.max(chart.series.length, 1);
  let bars = "";
  chart.series.forEach((s, si) => {
    chart.categories.forEach((_, ci) => {
      const key = s.valueKeys[ci];
      const value = nums.get(key);
      if (value === undefined) return;
      const v = values[key];
      const top = Math.min(sc.y(value), zero);
      const h = Math.abs(sc.y(value) - zero);
      const x = at.pad.l + step * ci + (step - groupW) / 2 + barW * si;
      const labelY = value < 0 ? top + h + 14 : top - 4;
      bars += `<rect class="wd-bar" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${(barW * 0.9).toFixed(1)}" height="${h.toFixed(1)}" style="fill:${color(si)}"><title>${esc(s.name)} ${esc(chart.categories[ci])} ${esc(formatValue(v))}</title></rect>`;
      bars += `<text x="${(x + barW * 0.45).toFixed(1)}" y="${labelY.toFixed(1)}" font-size="${at.valueSize}" text-anchor="middle" fill="currentColor">${esc(formatValue(v))}</text>`;
    });
  });
  return axes(chart, sc, values, at) + bars + legend(chart, at.legend);
}

function lineSvg(chart: DeckChart, values: Record<string, DeckValue>, at: Layout): string {
  const nums = plotted(chart, values);
  const sc = scale([...nums.values()], at);
  const step = stepOf(chart, at);
  let out = "";
  chart.series.forEach((s, si) => {
    const pts = chart.categories.flatMap((_, ci) => {
      const value = nums.get(s.valueKeys[ci]);
      if (value === undefined) return [];
      return [[at.pad.l + step * (ci + 0.5), sc.y(value)] as const];
    });
    out += `<polyline fill="none" stroke-width="2" style="stroke:${color(si)}" points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}"/>`;
    pts.forEach(([x, y]) => (out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" style="fill:${color(si)}"/>`));
  });
  return axes(chart, sc, values, at) + out + legend(chart, at.legend);
}

function svg(chart: DeckChart, values: Record<string, DeckValue>, at: Layout, attrs = ""): string {
  const label = chart.title ? ` aria-label="${esc(chart.title)}"` : "";
  return `<svg${attrs} viewBox="0 0 ${at.w} ${at.h}" width="100%" role="img"${label}>${chart.type === "line" ? lineSvg(chart, values, at) : barSvg(chart, values, at)}</svg>`;
}

function tableHtml(chart: DeckChart, values: Record<string, DeckValue>): string {
  const head = `<tr><th></th>${chart.series.map((s) => `<th>${esc(s.name)}</th>`).join("")}</tr>`;
  const rows = chart.categories
    .map((c, ci) => `<tr><th>${esc(c)}</th>${chart.series.map((s) => { const v = values[s.valueKeys[ci]]; return `<td>${v && !isMissing(v) ? esc(formatValue(v)) : ""}</td>`; }).join("")}</tr>`)
    .join("");
  return `<table class="wd-table">${head}${rows}</table>`;
}

/**
 * `fileNames` maps source file ids to the names shown under the chart; a file missing from the map shows
 * as deleted. Without a map, as on a published page, the chart does not say where its numbers come from. `w` is the page's words.
 */
export function renderChart(chart: DeckChart, values: Record<string, DeckValue>, fileNames?: Record<string, string>, w: Words = wordsFor()): string {
  const phone = chart.type === "table" ? null : narrow(chart, values);
  // direction: a right-to-left page would otherwise flip what text-anchor="start" and "end" mean
  const body = chart.type === "table"
    ? tableHtml(chart, values)
    : svg(chart, values, wide(chart)) + (phone ? svg(chart, values, phone, ' class="wd-phone" direction="ltr"') : "");
  const files = fileNames ? sourceNames(chart, values, w, fileNames) : [];
  const absent = [...new Set(chart.series.flatMap((s) => s.valueKeys.slice(0, chart.categories.length)).filter((k) => isMissing(values[k])))];
  const todo = absent.map((k) => `<span class="wd-todo">${w.missing}${esc(k)}</span>`).join(" ");
  const src = files.map((f) => `<span class="wd-src" title="${esc(f)}">${esc(f.length > 14 ? f.slice(0, 12) + "…" : f)}</span>`).join(" ");
  const cap = [chart.title ? esc(chart.title) : "", src, todo].filter(Boolean).join(" ");
  const figcaption = cap ? `<figcaption>${cap}</figcaption>` : "";
  return `<figure class="wd-chart" data-key="${esc(chart.key)}"${phone ? " data-phone" : ""}>${body}${figcaption}</figure>`;
}
