// Incremental parser for the report model's tagged output. Pure, no DB.
import type { DeckChart, DeckValue } from "../../../../packages/deck/src/data";

export type ReportEvent =
  | { type: "data"; values: DeckValue[]; charts: DeckChart[] }
  | { type: "slide"; index: number; markdown: string }
  | { type: "reply"; text: string }
  | { type: "error"; message: string };

const TAGS = ["data", "slide", "reply"] as const;
type Tag = (typeof TAGS)[number];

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
      const close = `</${tag}>`;
      const end = this.buf.indexOf(close, start);
      if (end === -1) { this.buf = this.buf.slice(at); return out; }
      const body = this.buf.slice(start, end);
      this.buf = this.buf.slice(end + close.length);
      out.push(...this.emit(tag, body));
    }
  }

  end(): ReportEvent[] {
    const open = TAGS.find((t) => this.buf.startsWith(`<${t}>`));
    this.buf = "";
    return open ? [{ type: "error", message: `输出在 <${open}> 处中断，内容不完整` }] : [];
  }

  private emit(tag: Tag, body: string): ReportEvent[] {
    if (tag === "slide") return [{ type: "slide", index: this.slides++, markdown: body.trim() }];
    if (tag === "reply") return [{ type: "reply", text: body.trim() }];
    try {
      const j = JSON.parse(body) as { values?: unknown; charts?: unknown };
      if (!j || typeof j !== "object" || !Array.isArray(j.values) || !Array.isArray(j.charts)) throw new Error("缺少 values 或 charts 数组");
      const values = (j.values as DeckValue[]).map((v) => ({ ...v, source: v.source ?? null, edited: null }));
      return [{ type: "data", values, charts: j.charts as DeckChart[] }];
    } catch (e) {
      return [{ type: "error", message: `<data> 不是有效的 JSON：${(e as Error).message}` }];
    }
  }
}
