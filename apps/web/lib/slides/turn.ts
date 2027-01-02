// Pure helpers for saving one chat turn of a report: Markdown assembly, value/chart carry-over, notices. No DB.
import { closeCode, parseFrontmatter, splitSlides } from "../../../../packages/deck/src/markdown";
import type { DeckChart, DeckData, DeckValue } from "../../../../packages/deck/src/data";
import { UserError } from "../errors";
import { makeT, type Lang } from "../i18n/core";
import type { ValidationResult } from "./sources";
import type { MergeResult } from "./merge";
import type { DerivedCheck } from "./derived";
import { msg, sentence } from "../i18n/errors";

const SEPARATOR = "\n\n---\n\n";
export const VALUE_REF = /\{\{v[:：]\s*([\w.-]+)\s*\}\}/g;
export const CHART_REF = /\{\{chart[:：]\s*([\w.-]+)\s*\}\}/g;

/** One item per key, the last one winning, in the order the winners arrived. */
export function dedupeByKey<T extends { key: string }>(items: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const item of items) { byKey.delete(item.key); byKey.set(item.key, item); }
  return [...byKey.values()];
}

/** The slides in a piece of Markdown, each complete on its own: a code block one leaves open is closed. */
const slidesIn = (markdown: string) => splitSlides(markdown).map((s) => closeCode(s.trim()));

/** The deck's slides, split the same way the renderer splits them (so indices match the preview). */
export const reportSlides = (markdown: string): string[] => slidesIn(parseFrontmatter(markdown).body);

/** The settings a whole deck begins with; "" when there are none. Other text between two "---" is a slide, not settings. */
function settingsOf(markdown: string): string {
  const [front = ""] = /^---\r?\n(?:[ \t]*(?:[\w-]+[ \t]*:[^\n]*)?\r?\n)+?---\r?\n(?=\s*\S)/.exec(markdown) ?? [];
  return /^[ \t]*(?:title|theme|lang)[ \t]*:/m.test(front) ? front : "";
}

/**
 * The deck Markdown after a change. Deck scope: the new slides are the whole deck. Slide scope: the `count` slides from
 * `slideIndex` on are replaced by the new ones; everything else, frontmatter included, is kept. A new slide that holds
 * a "---" becomes several, and what one slide leaves open does not reach the next.
 */
export function assembleMarkdown(current: string, slides: string[], slideIndex: number | null, count = 1): string {
  let front = slideIndex === null ? "" : current.slice(0, current.length - parseFrontmatter(current).body.length);
  const [first = "", ...rest] = slides.map((s) => s.trim()).filter(Boolean);
  const settings = !front && !slideIndex ? settingsOf(first) : "";
  front ||= settings;
  const fresh = [first.slice(settings.length), ...rest].flatMap(slidesIn);
  if (!fresh.length) throw new UserError(msg("ai.noSlides"));
  if (slideIndex === null) return front + fresh.join(SEPARATOR) + "\n";
  const existing = reportSlides(current);
  if (slideIndex < 0 || slideIndex >= existing.length) throw new UserError(msg("slide.gone"));
  existing.splice(slideIndex, count, ...fresh);
  return front + existing.join(SEPARATOR) + "\n";
}

/** The deck Markdown without the slide at `slideIndex`; frontmatter and the other slides are kept. The last page cannot go. */
export function removeSlide(current: string, slideIndex: number): string {
  const { body } = parseFrontmatter(current);
  const front = current.slice(0, current.length - body.length);
  const existing = reportSlides(current);
  if (slideIndex < 0 || slideIndex >= existing.length) throw new UserError(msg("slide.missing", { n: slideIndex + 1 }));
  if (existing.length === 1) throw new UserError(msg("slide.last"));
  existing.splice(slideIndex, 1);
  return front + existing.join(SEPARATOR) + "\n";
}

/** Moves slide `from` to `to`, keeping frontmatter and all other slides intact. */
export function moveSlide(current: string, from: number, to: number): string {
  const { body } = parseFrontmatter(current);
  const front = current.slice(0, current.length - body.length);
  const existing = reportSlides(current);
  if (from < 0 || from >= existing.length || to < 0 || to >= existing.length || from === to) return current;
  const [moved] = existing.splice(from, 1);
  existing.splice(to, 0, moved);
  return front + existing.join(SEPARATOR) + "\n";
}

/** Inserts `slideMarkdown` at `at` (defaults to the end of the deck), keeping frontmatter and all other slides intact. */
export function insertSlide(current: string, slideMarkdown: string, at?: number): string {
  const { body } = parseFrontmatter(current);
  const front = current.slice(0, current.length - body.length);
  const existing = reportSlides(current);
  const fresh = slidesIn(slideMarkdown.trim());
  if (!fresh.length) throw new UserError(msg("ai.noSlides"));
  const pos = at === undefined ? existing.length : Math.max(0, Math.min(existing.length, at));
  existing.splice(pos, 0, ...fresh);
  return front + existing.join(SEPARATOR) + "\n";
}

/**
 * Replaces only the specified 0-based slide indices in `current`, leaving frontmatter and every untouched slide
 * byte-for-byte identical. Duplicate indices keep the last replacement.
 */
export function assembleReplacedSlides(current: string, replacements: { index: number; markdown: string }[]): string {
  if (!replacements.length) throw new UserError(msg("ai.noSlides"));
  const { body } = parseFrontmatter(current);
  const front = current.slice(0, current.length - body.length);
  const existing = reportSlides(current);
  const byIndex = new Map<number, string>();
  for (const r of replacements) {
    if (r.index < 0 || r.index >= existing.length) throw new UserError(msg("slide.gone"));
    byIndex.set(r.index, r.markdown);
  }
  // Apply from highest index down so a replacement containing "---" does not shift earlier indices.
  for (const [idx, md] of [...byIndex.entries()].sort((a, b) => b[0] - a[0])) {
    const fresh = slidesIn(md.trim());
    if (!fresh.length) throw new UserError(msg("ai.noSlides"));
    existing.splice(idx, 1, ...fresh);
  }
  return front + existing.join(SEPARATOR) + "\n";
}

/** Bigram Dice similarity in [0, 1] for distinguishing an edited existing slide from a newly added slide. */
function slideSimilarity(a: string, b: string): number {
  const s1 = a.trim(), s2 = b.trim();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return s1 === s2 ? 1 : 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const n = counts.get(bg) ?? 0;
    if (n > 0) { shared++; counts.set(bg, n - 1); }
  }
  return (2 * shared) / (s1.length - 1 + (s2.length - 1));
}

/**
 * When a deck gained slides (`after.length > before.length` and `before.length > 0`), returns the 0-based index in
 * `after` of the newly added slide (ignoring in-place edits of existing slides), or null when no slide was added.
 */
export function addedSlideIndex(before: string[], after: string[]): number | null {
  if (!before.length || after.length <= before.length) return null;
  const m = before.length;
  const n = after.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = before[i] === after[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const anchors: [number, number][] = [[-1, -1]];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (before[i] === after[j]) { anchors.push([i, j]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  anchors.push([m, n]);
  for (let a = 0; a + 1 < anchors.length; a++) {
    const [bStart, aStart] = [anchors[a][0] + 1, anchors[a][1] + 1];
    const [bEnd, aEnd] = anchors[a + 1];
    const [bg, ag] = [bEnd - bStart, aEnd - aStart];
    if (ag <= bg) continue;
    if (bg === 0) return aStart;
    // Both an edit and an insertion happened in this gap: match each before-slide to its closest after-slide.
    const pairs: { bi: number; ai: number; sim: number }[] = [];
    for (let bi = bStart; bi < bEnd; bi++) {
      for (let ai = aStart; ai < aEnd; ai++) {
        pairs.push({ bi, ai, sim: slideSimilarity(before[bi], after[ai]) });
      }
    }
    pairs.sort((x, y) => y.sim - x.sim || x.bi - y.bi || x.ai - y.ai);
    const matchedBefore = new Set<number>();
    const matchedAfter = new Set<number>();
    for (const p of pairs) {
      if (matchedBefore.has(p.bi) || matchedAfter.has(p.ai)) continue;
      matchedBefore.add(p.bi);
      matchedAfter.add(p.ai);
    }
    for (let ai = aStart; ai < aEnd; ai++) if (!matchedAfter.has(ai)) return ai;
  }
  return n - 1;
}

export const refs = (markdown: string, re: RegExp) => [...markdown.matchAll(re)].map((m) => m[1]);

/**
 * The model only re-emits values that are new or changed, so on a whole-deck turn the unedited values it
 * still uses must be carried over (mergeValues drops unedited keys missing from incoming in deck scope).
 * Returns the current unedited values reachable from the new Markdown, via charts and derived inputs,
 * that are not in `incoming`. Edited values are kept by mergeValues itself.
 */
export function carryReferencedValues(
  current: Record<string, DeckValue>,
  incoming: DeckValue[],
  markdown: string,
  charts: DeckChart[],
): DeckValue[] {
  const incomingByKey = new Map(incoming.map((v) => [v.key, v]));
  const lookup = (key: string) => incomingByKey.get(key) ?? current[key];
  const seen = new Set<string>();
  const queue = [...refs(markdown, VALUE_REF), ...charts.flatMap((c) => c.series.flatMap((s) => s.valueKeys))];
  while (queue.length) {
    const key = queue.pop()!;
    if (seen.has(key)) continue;
    seen.add(key);
    const src = lookup(key)?.source;
    if (src?.kind === "derived") queue.push(...src.of);
  }
  return [...seen].filter((k) => !incomingByKey.has(k) && current[k] && !current[k].edited).map((k) => current[k]);
}

/** Charts after a turn: incoming wins by key; a whole-deck turn keeps only charts the new Markdown references. */
export function pickCharts(
  current: Record<string, DeckChart>,
  incoming: DeckChart[],
  markdown: string,
  scope: "deck" | "slide",
): Record<string, DeckChart> {
  const all: Record<string, DeckChart> = { ...current };
  for (const c of incoming) all[c.key] = c;
  if (scope === "slide") return all;
  const used = new Set(refs(markdown, CHART_REF));
  return Object.fromEntries(Object.entries(all).filter(([k]) => used.has(k)));
}

const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

/** Notes for the employee, in `lang`, about what verification and merging changed. */
export function turnNotices(o: {
  labels: Record<string, string>;
  dropped: ValidationResult["dropped"];
  corrected: ValidationResult["corrected"];
  sourceChanged: MergeResult["sourceChanged"];
  mismatched: DerivedCheck["mismatched"];
}, lang: Lang): string[] {
  const t = makeT(lang);
  const name = (key: string) => o.labels[key] || key;
  return [
    ...o.dropped.map((d) => t("「{name}」没有采用：{reason}", { name: name(d.key), reason: sentence(lang, d.reason) })),
    ...o.corrected.map((c) => t("「{name}」按来源文件改为 {to}（模型写的是 {from}）", { name: name(c.key), to: text(c.to), from: text(c.from) })),
    ...o.sourceChanged.map((s) => t("「{name}」保留了手动修改的 {edited}，来源文件里现在是 {now}", { name: name(s.key), edited: text(s.edited), now: text(s.fileNow) })),
    ...o.mismatched.map((m) => t("「{name}」按公式算出来是 {shown}，AI 自己算的是 {claimed}，请核对", { name: name(m.key), shown: m.shown, claimed: m.claimed })),
  ];
}

/**
 * Model history from stored messages (oldest first): only completed turns, i.e. a user message directly
 * followed by an assistant reply. Failed or abandoned turns leave a lone user message and are skipped.
 */
export function completedTurns(
  messages: { role: "user" | "assistant"; content: string }[],
  maxTurns: number,
): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (let i = 0; i + 1 < messages.length; i++) {
    if (messages[i].role === "user" && messages[i + 1].role === "assistant") {
      out.push({ role: "user", content: messages[i].content }, { role: "assistant", content: messages[i + 1].content });
      i++;
    }
  }
  return out.slice(-maxTurns * 2);
}

/**
 * Slide-scope turns can change values and charts that other slides also show. Lists, per changed key,
 * the other pages (1-based) that reference it directly, through a chart, or through a derived value
 * (derived values are compared after recomputing), so the change is not silent.
 */
export function otherSlideNotices(o: {
  slides: string[];
  /** Indices [start, end) of the slides this turn wrote. */
  written: [number, number];
  before: DeckData;
  after: DeckData;
}, lang: Lang): string[] {
  const t = makeT(lang);
  const changedValues = Object.keys(o.after.values).filter((k) => o.before.values[k] && !same(o.before.values[k].value, o.after.values[k].value));
  const changedCharts = Object.keys(o.after.charts).filter((k) => o.before.charts[k] && JSON.stringify(o.before.charts[k]) !== JSON.stringify(o.after.charts[k]));
  if (!changedValues.length && !changedCharts.length) return [];
  const pagesFor = (key: string, kind: "v" | "chart") => o.slides.flatMap((md, i) => {
    if (i >= o.written[0] && i < o.written[1]) return [];
    const charts = refs(md, CHART_REF);
    const hit = kind === "chart"
      ? charts.includes(key)
      : refs(md, VALUE_REF).includes(key) || charts.some((c) => o.after.charts[c]?.series.some((s) => s.valueKeys.includes(key)));
    return hit ? [i + 1] : [];
  });
  const line = (name: string, pages: number[]) => t("「{name}」也出现在第 {pages} 页，已一并更新", { name, pages: pages.join(lang === "zh" ? "、" : ", ") });
  return [
    ...changedValues.map((k) => [o.after.values[k].label || k, pagesFor(k, "v")] as const),
    ...changedCharts.map((k) => [o.after.charts[k].title || k, pagesFor(k, "chart")] as const),
  ].filter(([, pages]) => pages.length).map(([name, pages]) => line(name, pages));
}

const same = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? a === b : String(a) === String(b));
