// Checks the model's claimed value sources against the real uploaded files. Pure, no DB.
import { isPercentFraction, percentText, type DeckValue } from "../../../../packages/deck/src/data";
import type { SheetCells } from "../extract/sheets";
import type { FileKind } from "../db/schema";

export type SourceFile = { id: string; name?: string; kind?: FileKind; pages: { page: number; text: string }[]; sheets: SheetCells[] | null };
export type ValidationResult = {
  values: DeckValue[];
  dropped: { key: string; reason: string }[];
  corrected: { key: string; from: unknown; to: unknown }[];
};

const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const sameNumber = (a: number, b: number) => close(a, b, 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
const squash = (s: string) => s.replace(/\s+/g, "");

/**
 * `userText` is everything the employee wrote in this conversation: a value with no source is kept only when
 * it appears there. The model's `display` is never trusted: it is dropped from every value, and a percent
 * cell gets its display from the cell itself.
 */
export function validateValues(values: DeckValue[], files: SourceFile[], userText = ""): ValidationResult {
  const out: DeckValue[] = [];
  const dropped: ValidationResult["dropped"] = [];
  const corrected: ValidationResult["corrected"] = [];
  const byId = new Map(files.map((f) => [f.id, f]));
  const said = squash(userText);

  for (const withDisplay of values) {
    const { display: _display, ...val } = withDisplay;
    void _display;
    const src = val.source;
    if (src?.kind === "derived") { out.push(val); continue; }
    if (!src) {
      const hasNumber = typeof val.value === "number" || /\d/.test(val.value);
      // raw text keeps "2026 12" as two numbers; the squashed copy matches text values typed with spaces
      if (!hasNumber || valueInQuote(val.value, userText) || valueInQuote(val.value, said)) out.push(val);
      else dropped.push({ key: val.key, reason: "没有来源文件，对话里也没有这个数" });
      continue;
    }
    const file = byId.get(src.fileId);
    if (!file) { dropped.push({ key: val.key, reason: "来源文件不存在" }); continue; }

    if (src.kind === "cell") {
      const sheet = file.sheets?.find((s) => s.name === src.sheet);
      if (!sheet) { dropped.push({ key: val.key, reason: `找不到工作表 ${src.sheet}` }); continue; }
      const cell = sheet.cells[src.cell];
      if (!cell) { dropped.push({ key: val.key, reason: `工作表 ${src.sheet} 没有单元格 ${src.cell}` }); continue; }
      const percent = cell.t === "n" && !!cell.w && cell.w.includes("%");
      let ok: boolean;
      if (typeof cell.v === "number" && typeof val.value === "number") {
        ok = sameNumber(val.value, cell.v) || (percent && close(val.value, cell.v * 100, 0.05));
      } else {
        ok = String(val.value).trim() === String(cell.v) || (!!cell.w && String(val.value).trim() === cell.w);
      }
      let kept: DeckValue = val;
      if (!ok) {
        const to = percent && val.unit === "%" && typeof cell.v === "number" ? Math.round(cell.v * 100 * 1e8) / 1e8 : cell.v;
        corrected.push({ key: val.key, from: val.value, to });
        kept = { ...val, value: to as number | string };
      }
      if (percent && typeof cell.v === "number" && typeof kept.value === "number") {
        // The fraction shows as the sheet shows it ("18%"); a value in points carries unit "%".
        kept = sameNumber(kept.value, cell.v)
          ? { ...kept, unit: undefined, display: percentDisplay(cell.v, cell.w!) }
          : { ...kept, unit: "%" };
        if (kept.unit === undefined) delete kept.unit;
      }
      out.push(kept);
      continue;
    }

    // quote
    const page = file.pages.find((p) => p.page === src.page);
    if (!page) { dropped.push({ key: val.key, reason: `第 ${src.page} 页不存在` }); continue; }
    const quote = squash(src.quote);
    if (!quote) { dropped.push({ key: val.key, reason: "引用原文为空" }); continue; }
    if (!squash(page.text).includes(quote)) { dropped.push({ key: val.key, reason: "引用原文不在该页中" }); continue; }
    if (!valueInQuote(val.value, quote)) { dropped.push({ key: val.key, reason: "数值不在引用原文中" }); continue; }
    out.push(val);
  }
  return { values: out, dropped, corrected };
}

/** The cell's own percent text when it is a plain percentage of v ("18%", "18.2%"), else v written as a percentage. */
function percentDisplay(v: number, w: string): string {
  const shown = { key: "", label: "", value: v, display: w.trim(), source: null, edited: null };
  return isPercentFraction(shown) ? w.trim() : percentText(v);
}

// Whole numbers only: cannot start or end inside a longer number ("18" is not in "118", "1.8" or "18.5").
// A following "%" or any non-digit is fine, so "18%" matches 18.
const NUMBER_TOKEN = /(?<!\d)(?<!\d[.,])-?\d[\d,]*(?:\.\d+)?(?!\d)/g;

function numbersIn(text: string): number[] {
  return (text.match(NUMBER_TOKEN) ?? []).map((t) => Number(t.replace(/,+$/, "").replace(/,/g, ""))).filter(Number.isFinite);
}

function valueInQuote(value: number | string, quote: string): boolean {
  if (typeof value === "string") {
    const text = squash(value);
    if (/^-?\d[\d,]*(?:\.\d+)?$/.test(text)) return numbersIn(quote).some((n) => sameNumber(n, Number(text.replace(/,/g, ""))));
    return quote.includes(text);
  }
  return numbersIn(quote).some((n) => sameNumber(n, value));
}
