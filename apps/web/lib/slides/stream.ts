// Incremental parser for the report model's tagged output. Pure, no DB.
import type { DeckChart, DeckValue, DerivedOp, ValueSource } from "../../../../packages/deck/src/data";

export type ReportEvent =
  | { type: "data"; values: DeckValue[]; charts: DeckChart[]; rejected: { key: string; reason: string }[] }
  | { type: "slide"; index: number; markdown: string }
  | { type: "reply"; text: string }
  /** The language the model says it writes in, as it wrote it. For the server only. */
  | { type: "lang"; code: string }
  | { type: "error"; message: string };

const PARTS = ["data", "slide", "reply"] as const;
export type ReportTag = (typeof PARTS)[number];
const TAGS = [...PARTS, "lang"] as const;
type Tag = (typeof TAGS)[number];
/** A <lang> written inside another part, closed or alone on its line. */
const LANG = /<lang>[ \t]*([\w-]*)[ \t]*(?:<\/lang>|$)\s*/gm;
/** A <lang> longer than this was never closed. */
const MAX_LANG = 40;

const KEY = /^[\w.-]+$/;
const OPS = ["sum", "diff", "product", "pct_change", "ratio", "avg"];
const CHART_TYPES = ["bar", "line", "table"];
const isStr = (x: unknown): x is string => typeof x === "string";
const isStrArray = (x: unknown): x is string[] => Array.isArray(x) && x.every(isStr);

function checkSource(src: unknown): ValueSource | null | string {
  if (src === null || src === undefined) return null;
  if (typeof src !== "object") return "来源格式不对";
  const s = src as Record<string, unknown>;
  if (s.kind === "cell") {
    return isStr(s.fileId) && isStr(s.sheet) && isStr(s.cell) ? { kind: "cell", fileId: s.fileId, sheet: s.sheet, cell: s.cell } : "单元格来源缺少 fileId、sheet 或 cell";
  }
  if (s.kind === "quote") {
    return isStr(s.fileId) && typeof s.page === "number" && Number.isInteger(s.page) && isStr(s.quote)
      ? { kind: "quote", fileId: s.fileId, page: s.page, quote: s.quote } : "引用来源缺少 fileId、页码或原文";
  }
  if (s.kind === "card") {
    return isStr(s.cardId) && isStr(s.field) ? { kind: "card", cardId: s.cardId, field: s.field } : "卡片来源缺少 cardId 或 field";
  }
  if (s.kind === "derived") {
    if (!isStr(s.op) || !OPS.includes(s.op)) return `不支持的公式 ${String(s.op)}`;
    return isStrArray(s.of) && s.of.length ? { kind: "derived", op: s.op as DerivedOp, of: s.of } : "公式缺少 of 列表";
  }
  return `不认识的来源类型 ${String(s.kind)}`;
}

/** A model value with only the fields the deck keeps (the model's display text is never taken), or why it was rejected. */
function checkValue(v: Record<string, unknown>): DeckValue | string {
  if (!isStr(v.key) || !KEY.test(v.key)) return "key 不合法";
  const ok = (typeof v.value === "number" && Number.isFinite(v.value)) || isStr(v.value);
  if (!ok) return "数值不是数字或文字";
  if (v.unit !== undefined && v.unit !== null && !isStr(v.unit)) return "单位不是文字";
  const source = checkSource(v.source);
  if (typeof source === "string") return source;
  return {
    key: v.key, label: isStr(v.label) ? v.label : v.key, value: v.value as number | string,
    ...(isStr(v.unit) && v.unit ? { unit: v.unit } : {}), source, edited: null,
  };
}

function checkChart(c: Record<string, unknown>): DeckChart | string {
  if (!isStr(c.key) || !KEY.test(c.key)) return "图表 key 不合法";
  if (!isStr(c.type) || !CHART_TYPES.includes(c.type)) return `不支持的图表类型 ${String(c.type)}`;
  if (!isStrArray(c.categories)) return "图表分类不是文字列表";
  const series = c.series;
  if (!Array.isArray(series) || !series.every((s) => s && typeof s === "object" && isStr(s.name) && isStrArray(s.valueKeys))) return "图表系列格式不对";
  return {
    key: c.key, type: c.type as DeckChart["type"], ...(isStr(c.title) ? { title: c.title } : {}), categories: c.categories,
    series: (series as { name: string; valueKeys: string[] }[]).map((s) => ({ name: s.name, valueKeys: s.valueKeys })),
  };
}

/** Length of the longest suffix of `s` that is a proper prefix of one of the opening tags. */
function partialOpenLen(s: string): number {
  let best = 0;
  for (const t of TAGS) {
    const open = `<${t}>`;
    for (let n = Math.min(open.length - 1, s.length); n > best; n--) {
      if (s.endsWith(open.slice(0, n))) { best = n; break; }
    }
  }
  return best;
}

/** `index` on slide events is 0-based, counted in the order slides arrive in this stream. */
export class ReportStreamParser {
  private buf = "";
  private slides = 0;

  push(chunk: string): ReportEvent[] {
    this.buf += chunk;
    const out: ReportEvent[] = [];
    for (;;) {
      let at = -1;
      let tag: Tag | null = null;
      for (const t of TAGS) {
        const i = this.buf.indexOf(`<${t}>`);
        if (i !== -1 && (at === -1 || i < at)) { at = i; tag = t; }
      }
      if (tag === null) {
        // Text outside tags is dropped, keeping only a possible half-arrived opening tag.
        this.buf = this.buf.slice(this.buf.length - partialOpenLen(this.buf));
        return out;
      }
      const start = at + tag.length + 2;
      if (tag === "lang" && this.unclosedLang(start)) { this.buf = this.buf.slice(start); continue; }
      const close = `</${tag}>`;
      const end = this.buf.indexOf(close, start);
      if (end === -1) { this.buf = this.buf.slice(at); return out; }
      const body = this.buf.slice(start, end);
      this.buf = this.buf.slice(end + close.length);
      out.push(...this.emit(tag, body));
    }
  }

  /** Whether the <lang> whose body starts at `start` is not going to be closed: a slip there must not swallow the page. */
  private unclosedLang(start: number): boolean {
    const rest = this.buf.slice(start);
    const next = rest.indexOf("<");
    if (next === -1) return rest.length > MAX_LANG;
    const tail = rest.slice(next, next + "</lang>".length);
    return !"</lang>".startsWith(tail);
  }

  /** The part whose body is arriving now, or null between parts. */
  get open(): ReportTag | null {
    return PARTS.find((t) => this.buf.startsWith(`<${t}>`)) ?? null;
  }

  end(): ReportEvent[] {
    const open = this.open;
    this.buf = "";
    return open ? [{ type: "error", message: `输出在 <${open}> 处中断，内容不完整` }] : [];
  }

  private emit(tag: Tag, body: string): ReportEvent[] {
    if (tag === "lang") return [{ type: "lang", code: body.trim() }];
    if (tag !== "data") {
      // a <lang> written inside a slide or the reply is still no text for a reader
      const langs = [...body.matchAll(LANG)].map((m): ReportEvent => ({ type: "lang", code: m[1] }));
      const text = body.replace(LANG, "").trim();
      return [...langs, tag === "slide" ? { type: "slide", index: this.slides++, markdown: text } : { type: "reply", text }];
    }
    try {
      // the model is told to send only what is new, so it often leaves out the list it has nothing for
      const j = { values: [], charts: [], ...(JSON.parse(body) as { values?: unknown; charts?: unknown } | null) };
      if (!Array.isArray(j.values) || !Array.isArray(j.charts)) throw new Error("values 和 charts 必须是数组");
      const rejected: { key: string; reason: string }[] = [];
      const keep = <T>(items: unknown[], check: (x: Record<string, unknown>) => T | string) => items.flatMap((x) => {
        const r = x && typeof x === "object" && !Array.isArray(x) ? check(x as Record<string, unknown>) : "不是对象";
        if (typeof r !== "string") return [r];
        const key = (x as { key?: unknown } | null)?.key;
        rejected.push({ key: typeof key === "string" ? key : "?", reason: r });
        return [];
      });
      const values = keep(j.values, checkValue);
      const charts = keep(j.charts, checkChart);
      return [{ type: "data", values, charts, rejected }];
    } catch (e) {
      return [{ type: "error", message: `<data> 不是有效的 JSON：${(e as Error).message}` }];
    }
  }
}
