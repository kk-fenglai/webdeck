// Pure helpers for the report studio UI and its server actions: which values a slide uses, manual edits,
// failed chat turns, and what the preview shows while a turn is streaming. No DB, no React.
import { computeDerived, type DeckChart, type DeckData, type DeckValue } from "../../../../packages/deck/src/data";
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

/**
 * The values after a manual edit in the data panel: the new value with `edited = { by, at, original }`
 * (original is the value before the first manual edit and survives later edits), stored display text dropped,
 * and every derived value recomputed. Derived values are read-only.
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
  const { display: _display, ...rest } = cur;
  void _display;
  const next: DeckValue = { ...rest, value, edited: { by, at, original: cur.edited ? cur.edited.original : cur.value } };
  return computeDerived({ ...values, [key]: next });
}

/** What the employee typed into a data cell: a number when it reads as one (commas allowed), else the text; null when blank. */
export function parseEditInput(text: string): number | string | null {
  const t = text.trim();
  if (!t) return null;
  if (/^-?\d[\d,]*(?:\.\d+)?$/.test(t)) {
    const n = Number(t.replace(/,/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return t;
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
