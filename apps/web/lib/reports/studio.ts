// Pure helpers for the report studio UI and its server actions: which values a slide uses, manual edits,
// failed chat turns, and what the preview shows while a turn is streaming. No DB, no React.
import { computeDerived, formatValue, type DeckChart, type DeckData, type DeckValue } from "../../../../packages/deck/src/data";
import { assembleMarkdown } from "./turn";

const VALUE_REF = /\{\{v[:：]\s*([\w.-]+)\s*\}\}/g;
const CHART_REF = /\{\{chart[:：]\s*([\w.-]+)\s*\}\}/g;

/** How a value reaches the slide: written in the text, plotted in a chart, or feeding a formula shown there. */
export type SlideKey = { key: string; via: "text" | "chart" | "formula" };

/**
 * The value keys one slide uses, for its data panel: `{{v:}}` references in order, then the values of its
 * charts, then (transitively) the inputs of derived values among them. Each key appears once. Text references
 * to unknown keys are kept so the panel can show them as missing; unknown charts are skipped.
 */
export function slideValueKeys(slideMarkdown: string, data: DeckData): SlideKey[] {
  const out: SlideKey[] = [];
  const seen = new Set<string>();
  const add = (key: string, via: SlideKey["via"]) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, via });
  };
  for (const m of slideMarkdown.matchAll(VALUE_REF)) add(m[1], "text");
  for (const m of slideMarkdown.matchAll(CHART_REF)) {
    for (const s of data.charts[m[1]]?.series ?? []) for (const k of s.valueKeys) add(k, "chart");
  }
  for (let i = 0; i < out.length; i++) {
    const src = data.values[out[i].key]?.source;
    if (src?.kind === "derived") for (const k of src.of) add(k, "formula");
  }
  return out;
}

const NUMBER = /^-?\d[\d,]*(?:\.\d+)?$/;
const toNumber = (t: string) => (NUMBER.test(t) ? Number(t.replace(/,/g, "")) : NaN);

/**
 * A value stored as a fraction but shown as a percentage: a spreadsheet cell 0.18 formatted "18%" keeps
 * value 0.18 and display "18%". The display may be rounded, so it matches when it is within half a unit of
 * its last decimal (0.1823 shown "18%", 0.1823 shown "18.2%"). Values stored in points carry unit "%"
 * instead and need no special care.
 */
export function isPercentFraction(v: DeckValue): boolean {
  if (typeof v.value !== "number" || !v.display) return false;
  const m = v.display.trim().match(/^(-?[\d,]*\.?\d+)\s*%$/);
  if (!m) return false;
  const shown = toNumber(m[1]);
  return Number.isFinite(shown) && Math.abs(shown - v.value * 100) <= 0.5 * 10 ** -decimalsOf(v.display) + 1e-9;
}

/** Decimals used in a "12.5%" style display (0 when none). */
const decimalsOf = (display: string) => display.match(/\.(\d+)\s*%/)?.[1].length ?? 0;

/** A fraction written as a percentage with exactly the decimals it needs (0.175 → "17.5%", 0.16 → "16%"), at most 4. */
const percentText = (fraction: number) => `${Number((fraction * 100).toFixed(4))}%`;

/** The text a data cell starts with: what the slide shows (formatValue), so "18%" stays "18%". */
export function editText(v: DeckValue): string {
  return formatValue(v);
}

/** The value before the first manual edit, written the way the slide wrote it ("18%", "515万元"). */
export function originalText(v: DeckValue): string {
  if (!v.edited) return "";
  const original = v.edited.original;
  if (typeof original === "number" && isPercentFraction(v)) return percentText(original);
  const { display: _display, ...rest } = v;
  void _display;
  return formatValue({ ...rest, value: original });
}

/**
 * What the employee typed into a data cell for value `v`, or null when blank or unusable.
 * A trailing unit (e.g. "万元", "%") is accepted; thousands commas are allowed. For a percent-fraction
 * value "17%" (or "17") means 0.17. A number value only accepts numbers, so derived values and charts
 * never receive text; a text value takes the text as typed.
 */
export function parseEditInput(text: string, v?: DeckValue): number | string | null {
  let t = text.trim();
  if (!t) return null;
  if (v && typeof v.value === "string") return t;
  if (v?.unit && t.endsWith(v.unit)) t = t.slice(0, -v.unit.length).trim();
  if (v && isPercentFraction(v)) {
    const n = toNumber(t.replace(/\s*%$/, ""));
    return Number.isFinite(n) ? Math.round(n * 1e8) / 1e10 : null;
  }
  const n = toNumber(t);
  if (Number.isFinite(n)) return n;
  return v ? null : t;
}

/**
 * The values after a manual edit in the data panel: the new value with `edited = { by, at, original }`
 * (original is the value before the first manual edit and survives later edits), and every derived value
 * recomputed. A percent-fraction value gets its display re-derived from the new value; any other
 * stored display text is dropped so the new value shows. Derived values are read-only, and a number value
 * only takes a number.
 */
export function applyManualEdit(
  values: Record<string, DeckValue>,
  key: string,
  value: number | string,
  by: string,
  at: string,
): Record<string, DeckValue> {
  const cur = values[key];
  if (!cur) throw new Error(`数字 ${key} 不存在`);
  if (cur.source?.kind === "derived") throw new Error("算出来的数字只读");
  if (typeof cur.value === "number" && (typeof value !== "number" || !Number.isFinite(value))) throw new Error("请输入数字");
  const { display, ...rest } = cur;
  const next: DeckValue = { ...rest, value, edited: { by, at, original: cur.edited ? cur.edited.original : cur.value } };
  // show exactly what was typed (17.5% stays "17.5%"), so the cell stays a percent cell
  if (display && isPercentFraction(cur) && typeof value === "number") next.display = percentText(value);
  return computeDerived({ ...values, [key]: next });
}

/** Marks user messages not directly followed by an assistant reply: those turns failed or were abandoned. */
export function markFailedTurns<M extends { role: "user" | "assistant" }>(messages: M[]): (M & { failed: boolean })[] {
  return messages.map((m, i) => ({ ...m, failed: m.role === "user" && messages[i + 1]?.role !== "assistant" }));
}

/**
 * The Markdown the preview shows while a turn streams. Whole-deck turns keep the old deck until the first new
 * slide arrives, then show only the new slides; slide turns replace the selected slide with what has arrived.
 */
export function previewMarkdown(base: string, streamed: string[], slideIndex: number | null): string {
  if (!streamed.some((s) => s.trim())) return base;
  try {
    return assembleMarkdown(base, streamed, slideIndex);
  } catch {
    return base;
  }
}

/** Data for the preview while streaming: incoming values and charts on top of the saved ones, manual edits winning, derived recomputed. */
export function streamingData(current: DeckData, values: DeckValue[], charts: DeckChart[]): DeckData {
  const merged: Record<string, DeckValue> = { ...current.values };
  for (const v of values) if (!current.values[v.key]?.edited) merged[v.key] = v;
  const forCompute = Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, v.edited ? { ...v, source: null } : v]));
  const computed = computeDerived(forCompute);
  const out = Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, v.edited ? v : computed[k]]));
  return { values: out, charts: { ...current.charts, ...Object.fromEntries(charts.map((c) => [c.key, c])) } };
}

/** Splits a server-sent-events buffer into complete `event:`/`data:` frames and the unfinished rest. */
export function parseSse(buffer: string): { events: { event: string; data: string }[]; rest: string } {
  const frames = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = frames.pop() ?? "";
  const events = frames.flatMap((frame) => {
    let event = "message";
    const data: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    return data.length ? [{ event, data: data.join("\n") }] : [];
  });
  return { events, rest };
}
