// What the Claude connector accepts as a page's content: the checks, and turning Claude's values into deck values. Pure.
import { computeDerived, type DeckChart, type DeckData, type DeckValue, type DerivedOp } from "../../../../packages/deck/src/data";
import { splitSlides } from "../../../../packages/deck/src/markdown";
import { MAX_PAGE_CHARS } from "../pages/finished";
import { extractDocument } from "../pages/patch";

export const MAX_SLIDES = 60;
const KEY = /^[a-z0-9_]+$/;
const OPS: DerivedOp[] = ["sum", "diff", "product", "pct_change", "ratio", "avg"];

/** A number as Claude gives it: stated in the conversation, or worked out from other values. */
export type ValueInput = { key: string; label: string; value: number | string; unit?: string; derived?: { op: DerivedOp; of: string[] } };
export type ChartInput = DeckChart;

/** A refusal whose message goes back to Claude as it is, so it can correct the call. */
export class ConnectorError extends Error {}

/**
 * The deck's data with Claude's values and charts written over it by key, and every calculated value worked out.
 * Values carry `origin: "claude"`: no file backs them.
 */
export function mergeData(current: DeckData, values: ValueInput[] = [], charts: ChartInput[] = []): DeckData {
  const out: DeckData = { values: { ...current.values }, charts: { ...current.charts } };
  for (const v of values) {
    if (!KEY.test(v.key)) throw new ConnectorError(`Value key "${v.key}" must be lowercase letters, digits and underscores.`);
    if (v.derived && !OPS.includes(v.derived.op)) throw new ConnectorError(`Value "${v.key}": unknown op "${v.derived.op}". Use one of ${OPS.join(", ")}.`);
    const value: DeckValue = {
      key: v.key, label: String(v.label || v.key).slice(0, 120), value: v.value, ...(v.unit ? { unit: String(v.unit).slice(0, 20) } : {}),
      source: v.derived ? { kind: "derived", op: v.derived.op, of: v.derived.of } : null, edited: null, origin: "claude",
    };
    out.values[v.key] = value;
  }
  for (const c of charts) {
    if (!KEY.test(c.key)) throw new ConnectorError(`Chart key "${c.key}" must be lowercase letters, digits and underscores.`);
    out.charts[c.key] = { key: c.key, type: c.type, ...(c.title ? { title: c.title } : {}), categories: c.categories, series: c.series };
  }
  out.values = computeDerived(out.values);
  return out;
}

const refs = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => m[1]);

/** Why this content cannot be saved, in words Claude can act on; null when it can. */
export function contentProblem(slides: string[], data: DeckData): string | null {
  if (slides.length === 0) return "A page needs at least one slide.";
  if (slides.length > MAX_SLIDES) return `A page holds at most ${MAX_SLIDES} slides; this has ${slides.length}. Merge or cut slides.`;
  if (slides.reduce((n, s) => n + s.length, 0) > MAX_PAGE_CHARS) return "The page is too long.";
  for (const [i, slide] of slides.entries()) {
    if (!slide.trim()) return `Slide ${i + 1} is empty.`;
    if (splitSlides(slide).length > 1) return `Slide ${i + 1} contains a line with only "---", which would split it in two. Give each slide as its own item instead.`;
    for (const key of refs(slide, /\{\{v[:：]\s*([\w.-]+)\s*\}\}/g)) if (!data.values[key]) return `Slide ${i + 1} uses {{v:${key}}} but no value "${key}" is defined. Pass it in "values".`;
    for (const key of refs(slide, /\{\{chart[:：]\s*([\w.-]+)\s*\}\}/g)) if (!data.charts[key]) return `Slide ${i + 1} uses {{chart:${key}}} but no chart "${key}" is defined. Pass it in "charts".`;
  }
  for (const chart of Object.values(data.charts)) {
    for (const s of chart.series) {
      if (s.valueKeys.length !== chart.categories.length) return `Chart "${chart.key}", series "${s.name}": needs one value key per category (${chart.categories.length}), has ${s.valueKeys.length}.`;
      const missing = s.valueKeys.find((k) => !data.values[k]);
      if (missing) return `Chart "${chart.key}" uses value "${missing}", which is not defined. Pass it in "values".`;
    }
  }
  for (const v of Object.values(data.values)) {
    const missing = v.source?.kind === "derived" ? v.source.of.find((k) => !data.values[k]) : undefined;
    if (missing) return `Value "${v.key}" is derived from "${missing}", which is not defined.`;
  }
  return null;
}

/** A Free page's HTML as it is saved: the one complete document in what Claude passed. A refusal says what to fix. */
export function freePageHtml(html: string): string {
  const doc = extractDocument(html);
  if (!doc) throw new ConnectorError('A Free page is one complete HTML document, from "<!DOCTYPE html>" to "</html>". Pass the whole document in "html".');
  if (doc.length > MAX_PAGE_CHARS) throw new ConnectorError(`The page is too long: at most ${MAX_PAGE_CHARS} characters of HTML.`);
  return doc;
}
