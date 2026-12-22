// Build-time SVG charts for report decks. Browser-safe, no dependencies.
import { formatNumber, formatValue, isMissing, type DeckChart, type DeckValue } from "./data";
import { wordsFor, type Words } from "./words";

const esc = (s: unknown) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

const W = 640;
const H = 300;
const PAD = { l: 48, r: 16, t: 16, b: 40 };
const PLOT_W = W - PAD.l - PAD.r;
const PLOT_H = H - PAD.t - PAD.b;
const color = (i: number) => `var(--wd-chart-${(i % 4) + 1})`;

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
function scale(nums: number[]) {
  const max = Math.max(0, ...nums);
  const min = Math.min(0, ...nums);
  const top = max === 0 && min === 0 ? 1 : max; // nothing to plot above zero: keep the baseline at the bottom
  const bottom = PAD.t + PLOT_H - (min < 0 ? NEG_RESERVE : 0);
  const span = top - min;
  const y = (n: number) => PAD.t + ((top - n) / span) * (bottom - PAD.t);
  return { max: top, min, y, bottom };
}

/** The names of the files, or of the product cards typed by hand, that the chart's numbers come from. */
function sourceNames(chart: DeckChart, values: Record<string, DeckValue>, w: Words, fileNames?: Record<string, string>): string[] {
  const names = new Set<string>();
  const seen = new Set<string>();
  const walk = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const src = values[key]?.source;
    if (!src) return;
    if (src.kind === "derived") src.of.forEach(walk);
    else if (src.kind === "card") names.add(src.file ?? src.card ?? w.knowledge);
    else names.add(fileNames ? fileNames[src.fileId] ?? w.fileDeleted : src.fileId);
  };
  chart.series.forEach((s) => s.valueKeys.forEach(walk));
  return [...names];
}

function legend(chart: DeckChart): string {
  if (chart.series.length < 2) return "";
  return chart.series
    .map((s, i) => `<text x="${PAD.l + i * 120}" y="${H - 6}" font-size="12" fill="currentColor"><tspan style="fill:${color(i)}">■</tspan> ${esc(s.name)}</text>`)
    .join("");
}

function axes(chart: DeckChart, sc: ReturnType<typeof scale>, values: Record<string, DeckValue>): string {
  const n = Math.max(chart.categories.length, 1);
  const step = PLOT_W / n;
  const labels = chart.categories
    .map((c, i) => `<text x="${(PAD.l + step * (i + 0.5)).toFixed(1)}" y="${H - PAD.b + 16}" font-size="12" text-anchor="middle" fill="currentColor">${esc(c)}</text>`)
    .join("");
  const zero = sc.y(0).toFixed(1);
  const base = `<line x1="${PAD.l}" y1="${zero}" x2="${W - PAD.r}" y2="${zero}" stroke="currentColor" stroke-opacity="0.4"/>`;
  // the axis ends at one of the values, whose unit tells a year from a quantity
  const unitOf = (n: number) => chart.series.flatMap((s) => s.valueKeys).map((k) => values[k]).find((v) => v?.value === n)?.unit;
  const tick = (n: number, y: number) => `<text x="${PAD.l - 6}" y="${y.toFixed(1)}" font-size="11" text-anchor="end" fill="currentColor">${esc(formatNumber(n, unitOf(n)))}</text>`;
  const top = tick(sc.max, PAD.t + 4);
  const bottom = sc.min < 0 ? tick(sc.min, sc.bottom) : "";
  return base + top + bottom + labels;
}

function barSvg(chart: DeckChart, values: Record<string, DeckValue>): string {
  const nums = plotted(chart, values);
  const sc = scale([...nums.values()]);
  const zero = sc.y(0);
  const n = Math.max(chart.categories.length, 1);
  const step = PLOT_W / n;
  const groupW = step * 0.7;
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
      const x = PAD.l + step * ci + (step - groupW) / 2 + barW * si;
      const labelY = value < 0 ? top + h + 14 : top - 4;
      bars += `<rect class="wd-bar" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${(barW * 0.9).toFixed(1)}" height="${h.toFixed(1)}" style="fill:${color(si)}"><title>${esc(s.name)} ${esc(chart.categories[ci])} ${esc(formatValue(v))}</title></rect>`;
      bars += `<text x="${(x + barW * 0.45).toFixed(1)}" y="${labelY.toFixed(1)}" font-size="11" text-anchor="middle" fill="currentColor">${esc(formatValue(v))}</text>`;
    });
  });
  return axes(chart, sc, values) + bars + legend(chart);
}

function lineSvg(chart: DeckChart, values: Record<string, DeckValue>): string {
  const nums = plotted(chart, values);
  const sc = scale([...nums.values()]);
  const n = Math.max(chart.categories.length, 1);
  const step = PLOT_W / n;
  let out = "";
  chart.series.forEach((s, si) => {
    const pts = chart.categories.flatMap((_, ci) => {
      const value = nums.get(s.valueKeys[ci]);
      if (value === undefined) return [];
      return [[PAD.l + step * (ci + 0.5), sc.y(value)] as const];
    });
    out += `<polyline fill="none" stroke-width="2" style="stroke:${color(si)}" points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}"/>`;
    pts.forEach(([x, y]) => (out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" style="fill:${color(si)}"/>`));
  });
  return axes(chart, sc, values) + out + legend(chart);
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
 * as deleted. Without a map (CLI, fixtures) the ids are shown as they are. `w` is the page's words.
 */
export function renderChart(chart: DeckChart, values: Record<string, DeckValue>, fileNames?: Record<string, string>, w: Words = wordsFor()): string {
  const body =
    chart.type === "table"
      ? tableHtml(chart, values)
      : `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img"${chart.title ? ` aria-label="${esc(chart.title)}"` : ""}>${chart.type === "line" ? lineSvg(chart, values) : barSvg(chart, values)}</svg>`;
  const files = sourceNames(chart, values, w, fileNames);
  const absent = [...new Set(chart.series.flatMap((s) => s.valueKeys.slice(0, chart.categories.length)).filter((k) => isMissing(values[k])))];
  const todo = absent.map((k) => `<span class="wd-todo">${w.missing}${esc(k)}</span>`).join(" ");
  const src = files.map((f) => `<span class="wd-src" title="${esc(f)}">${esc(f.length > 14 ? f.slice(0, 12) + "…" : f)}</span>`).join(" ");
  const cap = [chart.title ? esc(chart.title) : "", src, todo].filter(Boolean).join(" ");
  const figcaption = cap ? `<figcaption>${cap}</figcaption>` : "";
  return `<figure class="wd-chart" data-key="${esc(chart.key)}">${body}${figcaption}</figure>`;
}
