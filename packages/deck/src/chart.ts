// Build-time SVG charts for report decks. Browser-safe, no dependencies.
import { formatNumber, formatValue, isMissing } from "./data";
import { esc } from "./html";
import { missingMarks } from "./missing";
import type { ShownChart, ShownValue } from "./shown";
import { wordsFor, type Words } from "./words";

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
  legend: Named[];
};
/** Where the name of a series goes, and the sample of its line before it when the lines are dashed. */
type Named = { x: number; y: number; line?: { x: number; y: number } };

/** The dashes of the lines after the first, for a theme whose colours are too alike to tell lines apart. The legend shows the same ones. */
const DASHES = ["", "8 5", "2 5", "14 4 2 4"];
const dashOf = (i: number) => DASHES[i % DASHES.length];
/** The sample of a line in the legend: long enough for the longest dashes to come round again, and the gap after it. */
const SAMPLE = 28, SAMPLE_GAP = 6;

const FULL_WIDTH = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
/** Estimated width of text in most fonts: there is no font to measure with at build time. */
const textWidth = (s: string, size = 12) =>
  size * [...s].reduce((sum, c) => sum + (FULL_WIDTH.test(c) ? 1 : /[\s.,:;'|!()iIjlt]/.test(c) ? 0.36 : /[rf]/.test(c) ? 0.42 : /[A-Zmw%@&]/.test(c) ? 0.74 : /[\d-]/.test(c) ? 0.64 : 0.57), 0);

/** The width to keep free for text at the edge of a drawing, enough in every theme's font: Vault's draws a 4 as wide as 0.75 of its size. scripts/verify-charts.mjs measures them. */
const roomFor = (s: string, size: number) => 1.2 * textWidth(s, size);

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

/** How far before the plot the axis numbers end. */
const TICK_GAP = 6;

/** The room left of the plot that the axis numbers take, written at `size`. */
function axisRoom(chart: ShownChart, values: Record<string, ShownValue>, size: number): number {
  const { max, min } = ends([...plotted(chart, values).values()]);
  return Math.ceil(Math.max(...[max, min].map((n) => roomFor(axisNumber(chart, values, n), size)))) + TICK_GAP + 2;
}

/** Where each series' name goes: in rows from (`left`, `y`) that stay within `w`, at least `column` apart. A name that does not fit beside the sample of its line goes below it. */
function legendAt(chart: ShownChart, dashed: boolean, left: number, y: number, w: number, column = 0): Layout["legend"] {
  const at: Layout["legend"] = [];
  let x = left;
  if (chart.series.length > 1) for (const s of chart.series) {
    const width = dashed ? SAMPLE + SAMPLE_GAP + roomFor(s.name, 12) : roomFor(`■ ${s.name}`, 12);
    if (x > left && x + width > w) { x = left; y += 18; }
    const line = dashed ? { x, y } : undefined, below = dashed && x + width > w;
    if (below) y += 18;
    at.push({ x: dashed && !below ? x + SAMPLE + SAMPLE_GAP : x, y, line });
    x += Math.max(column, width + 12);
  }
  return at;
}

/** The drawing for everything wider than a phone. */
function wide(chart: ShownChart, values: Record<string, ShownValue>, dashed: boolean): Layout {
  const w = 640;
  const plotBottom = 260;
  // short numbers all get the same room, so the charts of a deck line up
  const l = Math.max(48, axisRoom(chart, values, 11));
  const legend = legendAt(chart, dashed, l, plotBottom + 34, w, 120);
  const h = (legend.at(-1)?.y ?? plotBottom + 34) + 6;
  return { w, h, pad: { l, r: 16, t: 16, b: h - plotBottom }, group: 0.7, valueSize: 11, ticks: true, labels: chart.categories.map((c) => [c]), legend };
}

/**
 * The drawing for phones, about as many units wide as a phone's text column has pixels, so text keeps its size.
 * Null when the labels do not fit; the wide drawing then scrolls sideways.
 */
function narrow(chart: ShownChart, values: Record<string, ShownValue>, dashed: boolean): Layout | null {
  const w = 320;
  const nums = plotted(chart, values);
  const bars = chart.type === "bar";
  // every bar carries its value, so only a line needs the axis numbers
  const l = bars ? 4 : axisRoom(chart, values, 12);
  const step = (w - l - 4) / Math.max(chart.categories.length, 1);
  const group = 0.9;
  const labels = chart.categories.map((c) => wrapLabel(c, step - 4));
  if (labels.some((x) => !x)) return null;
  const valueRoom = chart.series.length > 1 ? (step * group) / chart.series.length : step - 2;
  if (bars && [...nums.keys()].some((k) => textWidth(formatValue(values[k])) > valueRoom)) return null;

  const lines = Math.max(1, ...labels.map((x) => x!.length));
  const plotBottom = 216;
  if (chart.series.length > 1 && chart.series.some((s) => roomFor(`■ ${s.name}`, 12) > w - 8)) return null;
  const legend = legendAt(chart, dashed, 4, plotBottom + 16 + lines * 14 + 8, w);
  const h = legend.length ? legend.at(-1)!.y + 6 : plotBottom + 8 + lines * 14;
  return { w, h, pad: { l, r: 4, t: 20, b: h - plotBottom }, group: chart.series.length > 1 ? group : 0.7, valueSize: 12, ticks: !bars, labels: labels as string[][], legend };
}

const color = (i: number) => `var(--wd-chart-${(i % 4) + 1})`;
/** How the line of a series is drawn, in the plot and in the legend. */
const stroke = (i: number, dashed: boolean) => `stroke-width="2" style="stroke:${color(i)}"${dashed && dashOf(i) ? ` stroke-dasharray="${dashOf(i)}"` : ""}`;

/** An end of the axis as text. It is one of the values, whose unit tells a year from a quantity. */
const axisNumber = (chart: ShownChart, values: Record<string, ShownValue>, n: number) =>
  formatNumber(n, chart.series.flatMap((s) => s.valueKeys).map((k) => values[k]).find((v) => v?.value === n)?.unit);

/** The numbers a chart can plot, keyed by value key; missing and non-numeric values are left out. */
function plotted(chart: ShownChart, values: Record<string, ShownValue>): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of chart.series) for (const k of s.valueKeys) {
    const v = values[k];
    if (v && !isMissing(v) && typeof v.value === "number") out.set(k, v.value);
  }
  return out;
}

/** The two ends of the axis: max ≥ 0 ≥ min. With nothing to plot above zero max is 1, which keeps the baseline at the bottom. */
function ends(nums: number[]) {
  const max = Math.max(0, ...nums);
  const min = Math.min(0, ...nums);
  return { max: max === 0 && min === 0 ? 1 : max, min };
}

/**
 * Vertical scale with the axis at zero: max ≥ 0 ≥ min, so negative values go below the baseline.
 * With negative values the plot gives up NEG_RESERVE at the bottom so their value labels clear the category labels.
 */
const NEG_RESERVE = 18;
function scale(nums: number[], { h, pad }: Layout) {
  const { max, min } = ends(nums);
  const bottom = h - pad.b - (min < 0 ? NEG_RESERVE : 0);
  const y = (n: number) => pad.t + ((max - n) / (max - min)) * (bottom - pad.t);
  return { max, min, y, bottom };
}

function legend(chart: ShownChart, at: Layout["legend"]): string {
  if (chart.series.length < 2) return "";
  return chart.series
    .map((s, i) => {
      const { x, y, line } = at[i];
      if (line) return `<line x1="${line.x}" y1="${line.y - 4}" x2="${line.x + SAMPLE}" y2="${line.y - 4}" ${stroke(i, true)}/><text x="${x.toFixed(1)}" y="${y}" font-size="12" fill="currentColor">${esc(s.name)}</text>`;
      return `<text x="${x}" y="${y}" font-size="12" fill="currentColor"><tspan style="fill:${color(i)}">■</tspan> ${esc(s.name)}</text>`;
    })
    .join("");
}

/** The middle of `text` when it is to be at `x`, moved as far as it takes to keep the text within the drawing. */
function middle(x: number, text: string, size: number, { w }: Layout): string {
  const half = Math.min(roomFor(text, size), w) / 2;
  return Math.min(Math.max(x, half), w - half).toFixed(1);
}

const stepOf = (chart: ShownChart, { w, pad }: Layout) => (w - pad.l - pad.r) / Math.max(chart.categories.length, 1);

function axes(chart: ShownChart, sc: ReturnType<typeof scale>, values: Record<string, ShownValue>, at: Layout): string {
  const { w, h, pad } = at;
  const step = stepOf(chart, at);
  const labels = at.labels
    .flatMap((lines, i) => lines.map((line, k) => `<text x="${middle(pad.l + step * (i + 0.5), line, 12, at)}" y="${h - pad.b + 16 + k * 14}" font-size="12" text-anchor="middle" fill="currentColor">${esc(line)}</text>`))
    .join("");
  const zero = sc.y(0).toFixed(1);
  const base = `<line x1="${pad.l}" y1="${zero}" x2="${w - pad.r}" y2="${zero}" stroke="currentColor" stroke-opacity="0.4"/>`;
  const tick = (n: number, y: number) => `<text x="${pad.l - TICK_GAP}" y="${y.toFixed(1)}" font-size="${at.valueSize}" text-anchor="end" fill="currentColor">${esc(axisNumber(chart, values, n))}</text>`;
  const top = at.ticks ? tick(sc.max, pad.t + 4) : "";
  const bottom = at.ticks && sc.min < 0 ? tick(sc.min, sc.bottom) : "";
  return base + top + bottom + labels;
}

function barSvg(chart: ShownChart, values: Record<string, ShownValue>, at: Layout): string {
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
      bars += `<text x="${middle(x + barW * 0.45, formatValue(v), at.valueSize, at)}" y="${labelY.toFixed(1)}" font-size="${at.valueSize}" text-anchor="middle" fill="currentColor">${esc(formatValue(v))}</text>`;
    });
  });
  return axes(chart, sc, values, at) + bars + legend(chart, at.legend);
}

function lineSvg(chart: ShownChart, values: Record<string, ShownValue>, at: Layout, dashed: boolean): string {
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
    out += `<polyline fill="none" ${stroke(si, dashed)} points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}"/>`;
    pts.forEach(([x, y]) => (out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" style="fill:${color(si)}"/>`));
  });
  return axes(chart, sc, values, at) + out + legend(chart, at.legend);
}

function svg(chart: ShownChart, values: Record<string, ShownValue>, at: Layout, dashed: boolean, attrs = ""): string {
  const label = chart.title ? ` aria-label="${esc(chart.title)}"` : "";
  // direction: a right-to-left page would otherwise flip what text-anchor="start" and "end" mean
  return `<svg${attrs} direction="ltr" viewBox="0 0 ${at.w} ${at.h}" width="100%" role="img"${label}>${chart.type === "line" ? lineSvg(chart, values, at, dashed) : barSvg(chart, values, at)}</svg>`;
}

function tableHtml(chart: ShownChart, values: Record<string, ShownValue>): string {
  const head = `<tr><th></th>${chart.series.map((s) => `<th>${esc(s.name)}</th>`).join("")}</tr>`;
  const rows = chart.categories
    .map((c, ci) => `<tr><th>${esc(c)}</th>${chart.series.map((s) => { const v = values[s.valueKeys[ci]]; return `<td>${v && !isMissing(v) ? esc(formatValue(v)) : ""}</td>`; }).join("")}</tr>`)
    .join("");
  return `<table class="wd-table">${head}${rows}</table>`;
}

/** `w` is the page's words. `key` is the chart's own, given only in the studio, where a click on the chart looks it up. `dashedLines` is the theme's. */
export function renderChart(chart: ShownChart, values: Record<string, ShownValue>, w: Words = wordsFor(), key?: string, dashedLines = false): string {
  const readers = key === undefined, dashed = dashedLines && chart.type === "line";
  const phone = chart.type === "table" ? null : narrow(chart, values, dashed);
  const body = chart.type === "table"
    ? tableHtml(chart, values)
    : svg(chart, values, wide(chart, values, dashed), dashed) + (phone ? svg(chart, values, phone, dashed, ' class="wd-phone"') : "");
  const absent = [...new Set(chart.series.flatMap((s) => s.valueKeys.slice(0, chart.categories.length)).filter((k) => isMissing(values[k])))];
  const todo = missingMarks(absent, values, w, readers);
  const src = (chart.sources ?? []).map((f) => `<span class="wd-src" title="${esc(f)}">${esc(f.length > 14 ? f.slice(0, 12) + "…" : f)}</span>`).join(" ");
  const cap = [chart.title ? esc(chart.title) : "", src, todo].filter(Boolean).join(" ");
  const figcaption = cap ? `<figcaption>${cap}</figcaption>` : "";
  return `<figure class="wd-chart"${readers ? "" : ` data-key="${esc(key)}"`}${phone ? " data-phone" : ""}>${body}${figcaption}</figure>`;
}
