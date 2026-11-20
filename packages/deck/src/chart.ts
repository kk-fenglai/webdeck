// Build-time SVG charts for report decks. Browser-safe, no dependencies.
import { formatValue, type DeckChart, type DeckValue } from "./data";

const esc = (s: unknown) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

const W = 640;
const H = 300;
const PAD = { l: 48, r: 16, t: 16, b: 40 };
const PLOT_W = W - PAD.l - PAD.r;
const PLOT_H = H - PAD.t - PAD.b;
const color = (i: number) => `var(--wd-chart-${(i % 4) + 1})`;

const num = (v: DeckValue | undefined) => (v && typeof v.value === "number" && Number.isFinite(v.value) ? v.value : 0);

function sourceFiles(chart: DeckChart, values: Record<string, DeckValue>): string[] {
  const files = new Set<string>();
  const seen = new Set<string>();
  const walk = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const src = values[key]?.source;
    if (!src) return;
    if (src.kind === "derived") src.of.forEach(walk);
    else files.add(src.fileId);
  };
  chart.series.forEach((s) => s.valueKeys.forEach(walk));
  return [...files];
}

function legend(chart: DeckChart): string {
  if (chart.series.length < 2) return "";
  return chart.series
    .map((s, i) => `<text x="${PAD.l + i * 120}" y="${H - 6}" font-size="12" fill="currentColor"><tspan style="fill:${color(i)}">■</tspan> ${esc(s.name)}</text>`)
    .join("");
}

function axes(chart: DeckChart, max: number): string {
  const n = Math.max(chart.categories.length, 1);
  const step = PLOT_W / n;
  const labels = chart.categories
    .map((c, i) => `<text x="${(PAD.l + step * (i + 0.5)).toFixed(1)}" y="${H - PAD.b + 16}" font-size="12" text-anchor="middle" fill="currentColor">${esc(c)}</text>`)
    .join("");
  const base = `<line x1="${PAD.l}" y1="${PAD.t + PLOT_H}" x2="${W - PAD.r}" y2="${PAD.t + PLOT_H}" stroke="currentColor" stroke-opacity="0.4"/>`;
  const top = `<text x="${PAD.l - 6}" y="${PAD.t + 4}" font-size="11" text-anchor="end" fill="currentColor">${esc(max.toLocaleString("en-US"))}</text>`;
  return base + top + labels;
}

function barSvg(chart: DeckChart, values: Record<string, DeckValue>): string {
  const all = chart.series.flatMap((s) => s.valueKeys.map((k) => num(values[k])));
  const max = Math.max(0, ...all) || 1;
  const n = Math.max(chart.categories.length, 1);
  const step = PLOT_W / n;
  const groupW = step * 0.7;
  const barW = groupW / Math.max(chart.series.length, 1);
  let bars = "";
  chart.series.forEach((s, si) => {
    chart.categories.forEach((_, ci) => {
      const v = values[s.valueKeys[ci]];
      if (!v) return;
      const h = (Math.max(num(v), 0) / max) * PLOT_H;
      const x = PAD.l + step * ci + (step - groupW) / 2 + barW * si;
      const y = PAD.t + PLOT_H - h;
      bars += `<rect class="wd-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(barW * 0.9).toFixed(1)}" height="${h.toFixed(1)}" style="fill:${color(si)}"><title>${esc(s.name)} ${esc(chart.categories[ci])} ${esc(v ? formatValue(v) : "")}</title></rect>`;
      bars += `<text x="${(x + barW * 0.45).toFixed(1)}" y="${(y - 4).toFixed(1)}" font-size="11" text-anchor="middle" fill="currentColor">${esc(formatValue(v))}</text>`;
    });
  });
  return axes(chart, max) + bars + legend(chart);
}

function lineSvg(chart: DeckChart, values: Record<string, DeckValue>): string {
  const all = chart.series.flatMap((s) => s.valueKeys.map((k) => num(values[k])));
  const max = Math.max(0, ...all) || 1;
  const n = Math.max(chart.categories.length, 1);
  const step = PLOT_W / n;
  let out = "";
  chart.series.forEach((s, si) => {
    const pts = chart.categories.flatMap((_, ci) => {
      if (!values[s.valueKeys[ci]]) return [];
      const x = PAD.l + step * (ci + 0.5);
      const y = PAD.t + PLOT_H - (Math.max(num(values[s.valueKeys[ci]]), 0) / max) * PLOT_H;
      return [[x, y] as const];
    });
    out += `<polyline fill="none" stroke-width="2" style="stroke:${color(si)}" points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}"/>`;
    pts.forEach(([x, y]) => (out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" style="fill:${color(si)}"/>`));
  });
  return axes(chart, max) + out + legend(chart);
}

function tableHtml(chart: DeckChart, values: Record<string, DeckValue>): string {
  const head = `<tr><th></th>${chart.series.map((s) => `<th>${esc(s.name)}</th>`).join("")}</tr>`;
  const rows = chart.categories
    .map((c, ci) => `<tr><th>${esc(c)}</th>${chart.series.map((s) => { const v = values[s.valueKeys[ci]]; return `<td>${v ? esc(formatValue(v)) : ""}</td>`; }).join("")}</tr>`)
    .join("");
  return `<table class="wd-table">${head}${rows}</table>`;
}

/**
 * `fileNames` maps source file ids to the names shown under the chart; a file missing from the map shows
 * "文件已删除". Without a map (CLI, fixtures) the ids are shown as they are.
 */
export function renderChart(chart: DeckChart, values: Record<string, DeckValue>, fileNames?: Record<string, string>): string {
  const body =
    chart.type === "table"
      ? tableHtml(chart, values)
      : `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img"${chart.title ? ` aria-label="${esc(chart.title)}"` : ""}>${chart.type === "line" ? lineSvg(chart, values) : barSvg(chart, values)}</svg>`;
  const files = [...new Set(sourceFiles(chart, values).map((id) => (fileNames ? fileNames[id] ?? "文件已删除" : id)))];
  const absent = [...new Set(chart.series.flatMap((s) => s.valueKeys.slice(0, chart.categories.length)).filter((k) => !values[k]))];
  const todo = absent.map((k) => `<span class="wd-todo">缺少数据：${esc(k)}</span>`).join(" ");
  const src = files.map((f) => `<span class="wd-src" title="${esc(f)}">${esc(f.length > 14 ? f.slice(0, 12) + "…" : f)}</span>`).join(" ");
  const cap = [chart.title ? esc(chart.title) : "", src, todo].filter(Boolean).join(" ");
  const figcaption = cap ? `<figcaption>${cap}</figcaption>` : "";
  return `<figure class="wd-chart" data-key="${esc(chart.key)}">${body}${figcaption}</figure>`;
}
