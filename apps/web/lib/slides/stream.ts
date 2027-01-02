// Incremental parser for the report model's tagged output. Pure, no DB.
import type { DeckChart, DeckValue, DerivedOp, ValueSource } from "../../../../packages/deck/src/data";
import { msg, type Message } from "../i18n/errors";

/** A <data> entry left out, and why. */
export type Rejected = { key: string; reason: Message };

export type ReportEvent =
  | { type: "data"; values: DeckValue[]; charts: DeckChart[]; rejected: Rejected[] }
  | { type: "slide"; index: number; markdown: string; /** 0-based slide index when the model emitted `<slide replace="N">`. */ replace?: number }
  | { type: "reply"; text: string }
  /** The language the model says it writes in, as it wrote it. For the server only. */
  | { type: "lang"; code: string }
  /** The language the model says its reply is in, as it wrote it. For the server only. */
  | { type: "replyLang"; code: string }
  /** `message` is for the person. `detail` tells the model what to repair and can quote what it wrote, so it goes nowhere else. */
  | { type: "error"; message: Message; detail: string };

const PARTS = ["data", "slide", "reply"] as const;
export type ReportTag = (typeof PARTS)[number];
const LANG_TAGS = ["lang", "reply-lang"] as const;
type LangTag = (typeof LANG_TAGS)[number];
const TAGS = [...PARTS, ...LANG_TAGS] as const;
type Tag = (typeof TAGS)[number];
const isLangTag = (tag: Tag): tag is LangTag => (LANG_TAGS as readonly Tag[]).includes(tag);
const langEvent = (tag: LangTag, code: string): ReportEvent => ({ type: tag === "lang" ? "lang" : "replyLang", code });
/** A <lang> or <reply-lang> written inside another part, closed or alone on its line. */
const LANG = /<(lang|reply-lang)>[ \t]*([\w-]*)[ \t]*(?:<\/\1>|$)\s*/gm;
/** One of these longer than this was never closed. */
const MAX_LANG = 40;
/** Empty `{{}}` braces outside code blocks never belong in slide Markdown. */
const EMPTY_BRACES = /\{\{\s*\}\}/g;
function stripEmptyBraces(md: string): string {
  return md
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, idx) => (idx % 2 ? part : part.replace(EMPTY_BRACES, "")))
    .join("");
}

const KEY = /^[\w.-]+$/;
const OPS = ["sum", "diff", "product", "pct_change", "ratio", "avg"];
const CHART_TYPES = ["bar", "line", "table"];
const isStr = (x: unknown): x is string => typeof x === "string";
const isStrArray = (x: unknown): x is string[] => Array.isArray(x) && x.every(isStr);

type Refused = { reason: Message };

function checkSource(src: unknown): ValueSource | null | Refused {
  if (src === null || src === undefined) return null;
  if (typeof src !== "object") return { reason: msg("value.source") };
  const s = src as Record<string, unknown>;
  if (s.kind === "cell") {
    return isStr(s.fileId) && isStr(s.sheet) && isStr(s.cell) ? { kind: "cell", fileId: s.fileId, sheet: s.sheet, cell: s.cell } : { reason: msg("value.cellSource") };
  }
  if (s.kind === "quote") {
    return isStr(s.fileId) && typeof s.page === "number" && Number.isInteger(s.page) && isStr(s.quote)
      ? { kind: "quote", fileId: s.fileId, page: s.page, quote: s.quote } : { reason: msg("value.quoteSource") };
  }
  if (s.kind === "card") {
    return isStr(s.cardId) && isStr(s.field) ? { kind: "card", cardId: s.cardId, field: s.field } : { reason: msg("value.cardSource") };
  }
  if (s.kind === "derived") {
    if (!isStr(s.op) || !OPS.includes(s.op)) return { reason: msg("value.formula", { op: String(s.op) }) };
    return isStrArray(s.of) && s.of.length ? { kind: "derived", op: s.op as DerivedOp, of: s.of } : { reason: msg("value.formulaOf") };
  }
  return { reason: msg("value.sourceKind", { type: String(s.kind) }) };
}

/** A model value with only the fields the deck keeps (the model's display text is never taken), or why it was rejected. */
function checkValue(v: Record<string, unknown>): DeckValue | Refused {
  if (!isStr(v.key) || !KEY.test(v.key)) return { reason: msg("value.key") };
  const ok = (typeof v.value === "number" && Number.isFinite(v.value)) || isStr(v.value);
  if (!ok) return { reason: msg("value.type") };
  if (v.unit !== undefined && v.unit !== null && !isStr(v.unit)) return { reason: msg("value.unit") };
  const source = checkSource(v.source);
  if (source && "reason" in source) return source;
  return {
    key: v.key, label: isStr(v.label) ? v.label : v.key, value: v.value as number | string,
    ...(isStr(v.unit) && v.unit ? { unit: v.unit } : {}), source, edited: null,
  };
}

function checkChart(c: Record<string, unknown>): DeckChart | Refused {
  if (!isStr(c.key) || !KEY.test(c.key)) return { reason: msg("chart.key") };
  if (!isStr(c.type) || !CHART_TYPES.includes(c.type)) return { reason: msg("chart.type", { type: String(c.type) }) };
  if (!isStrArray(c.categories)) return { reason: msg("chart.categories") };
  const series = c.series;
  if (!Array.isArray(series) || !series.every((s) => s && typeof s === "object" && isStr(s.name) && isStrArray(s.valueKeys))) return { reason: msg("chart.series") };
  return {
    key: c.key, type: c.type as DeckChart["type"], ...(isStr(c.title) ? { title: c.title } : {}), categories: c.categories,
    series: (series as { name: string; valueKeys: string[] }[]).map((s) => ({ name: s.name, valueKeys: s.valueKeys })),
  };
}

const isRefused = (r: object): r is Refused => "reason" in r;

const SLIDE_ATTR_OPEN = /<slide[ \t]+([^<>]*)>/;
const SLIDE_REPLACE_ATTR = /^replace[ \t]*=[ \t]*(?:"(\d+)"|'(\d+)')$/;
const PARTIAL_SLIDE_ATTR = /<slide[ \t][^<>]*$/;

/** Length of the longest suffix of `s` that is a proper prefix of one of the opening tags. */
function partialOpenLen(s: string): number {
  let best = 0;
  for (const t of TAGS) {
    const open = `<${t}>`;
    for (let n = Math.min(open.length - 1, s.length); n > best; n--) {
      if (s.endsWith(open.slice(0, n))) { best = n; break; }
    }
  }
  const m = PARTIAL_SLIDE_ATTR.exec(s);
  if (m && m[0].length > best) best = m[0].length;
  return best;
}

/** `index` on slide events is 0-based, counted in the order slides arrive in this stream. */
export class ReportStreamParser {
  private buf = "";
  private slides = 0;
  private slideMode: "deck" | "replace" | null = null;

  push(chunk: string): ReportEvent[] {
    this.buf += chunk;
    const out: ReportEvent[] = [];
    for (;;) {
      let at = -1;
      let openLen = 0;
      let tag: Tag | null = null;
      let replace: number | undefined;
      for (const t of TAGS) {
        const i = this.buf.indexOf(`<${t}>`);
        if (i !== -1 && (at === -1 || i < at)) { at = i; openLen = t.length + 2; tag = t; replace = undefined; }
      }
      const rep = SLIDE_ATTR_OPEN.exec(this.buf);
      if (rep && (at === -1 || rep.index < at)) {
        const attr = SLIDE_REPLACE_ATTR.exec(rep[1].trim());
        if (!attr) {
          this.buf = this.buf.slice(rep.index + rep[0].length);
          out.push({ type: "error", message: msg("ai.badData"), detail: '无效的 <slide> 标签属性，修改单页请使用 <slide replace="N">（N 为从 1 开始的页号）' });
          return out;
        }
        at = rep.index;
        openLen = rep[0].length;
        tag = "slide";
        replace = Number(attr[1] ?? attr[2]) - 1;
      }
      if (tag === null) {
        // Text outside tags is dropped, keeping only a possible half-arrived opening tag.
        this.buf = this.buf.slice(this.buf.length - partialOpenLen(this.buf));
        return out;
      }
      const start = at + openLen;
      if (isLangTag(tag) && this.unclosedLang(tag, start)) { this.buf = this.buf.slice(start); continue; }
      const close = `</${tag}>`;
      const end = this.buf.indexOf(close, start);
      if (end === -1) { this.buf = this.buf.slice(at); return out; }
      const body = this.buf.slice(start, end);
      this.buf = this.buf.slice(end + close.length);
      out.push(...this.emit(tag, body, replace));
    }
  }

  /** Whether the language tag whose body starts at `start` is not going to be closed: a slip there must not swallow the page. */
  private unclosedLang(tag: LangTag, start: number): boolean {
    const close = `</${tag}>`;
    const rest = this.buf.slice(start);
    const next = rest.indexOf("<");
    if (next === -1) return rest.length > MAX_LANG;
    const tail = rest.slice(next, next + close.length);
    return !close.startsWith(tail);
  }

  /** The part whose body is arriving now, or null between parts. */
  get open(): ReportTag | null {
    const rep = SLIDE_ATTR_OPEN.exec(this.buf);
    if (rep && rep.index === 0) return "slide";
    return PARTS.find((t) => this.buf.startsWith(`<${t}>`)) ?? null;
  }

  /** 0-based slide index when the open tag is `<slide replace="N">` (N >= 1), else null. */
  get openReplace(): number | null {
    const rep = SLIDE_ATTR_OPEN.exec(this.buf);
    if (!rep || rep.index !== 0) return null;
    const attr = SLIDE_REPLACE_ATTR.exec(rep[1].trim());
    if (!attr) return null;
    const n = Number(attr[1] ?? attr[2]);
    return n >= 1 ? n - 1 : null;
  }

  end(): ReportEvent[] {
    const open = this.open;
    this.buf = "";
    return open ? [{ type: "error", message: msg("ai.cutOff"), detail: `输出在 <${open}> 处中断，内容不完整` }] : [];
  }

  private emit(tag: Tag, body: string, replace?: number): ReportEvent[] {
    if (isLangTag(tag)) return [langEvent(tag, body.trim())];
    if (tag !== "data") {
      // a language tag written inside a slide or the reply is still no text for a reader
      const langs = [...body.matchAll(LANG)].map((m) => langEvent(m[1] as LangTag, m[2]));
      const text = body.replace(LANG, "").trim();
      if (tag === "slide") {
        const mode = replace !== undefined ? "replace" : "deck";
        if (this.slideMode && this.slideMode !== mode) {
          return [{ type: "error", message: msg("ai.badData"), detail: '不要在同一轮里混用 <slide> 和 <slide replace="N">' }];
        }
        this.slideMode = mode;
        return [...langs, { type: "slide", index: this.slides++, markdown: stripEmptyBraces(text), ...(replace !== undefined ? { replace } : {}) }];
      }
      return [...langs, { type: "reply", text }];
    }
    try {
      // the model is told to send only what is new, so it often leaves out the list it has nothing for
      const j = { values: [], charts: [], ...(JSON.parse(body) as { values?: unknown; charts?: unknown } | null) };
      if (!Array.isArray(j.values) || !Array.isArray(j.charts)) throw new Error("values 和 charts 必须是数组");
      const rejected: Rejected[] = [];
      const keep = <T extends object>(items: unknown[], check: (x: Record<string, unknown>) => T | Refused) => items.flatMap((x) => {
        const r = x && typeof x === "object" && !Array.isArray(x) ? check(x as Record<string, unknown>) : { reason: msg("value.notObject") };
        if (!isRefused(r)) return [r];
        const key = (x as { key?: unknown } | null)?.key;
        rejected.push({ key: typeof key === "string" ? key : "?", reason: r.reason });
        return [];
      });
      const values = keep(j.values, checkValue);
      const charts = keep(j.charts, checkChart);
      return [{ type: "data", values, charts, rejected }];
    } catch (e) {
      return [{ type: "error", message: msg("ai.badData"), detail: `<data> 不是有效的 JSON：${(e as Error).message}` }];
    }
  }
}
