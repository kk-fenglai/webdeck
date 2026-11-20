// Checks the model's claimed value sources against the real uploaded files. Pure, no DB.
import type { DeckValue } from "../../../../packages/deck/src/data";
import type { SheetCells } from "../extract/sheets";

export type SourceFile = { id: string; name?: string; pages: { page: number; text: string }[]; sheets: SheetCells[] | null };
export type ValidationResult = {
  values: DeckValue[];
  dropped: { key: string; reason: string }[];
  corrected: { key: string; from: unknown; to: unknown }[];
};

const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const sameNumber = (a: number, b: number) => close(a, b, 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
const squash = (s: string) => s.replace(/\s+/g, "");

export function validateValues(values: DeckValue[], files: SourceFile[]): ValidationResult {
  const out: DeckValue[] = [];
  const dropped: ValidationResult["dropped"] = [];
  const corrected: ValidationResult["corrected"] = [];
  const byId = new Map(files.map((f) => [f.id, f]));

  for (const val of values) {
    const src = val.source;
    if (!src || src.kind === "derived") { out.push(val); continue; }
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
      if (ok) { out.push(val); continue; }
      const to = percent && val.unit === "%" && typeof cell.v === "number" ? Math.round(cell.v * 100 * 1e8) / 1e8 : cell.v;
      corrected.push({ key: val.key, from: val.value, to });
      out.push({ ...val, value: to as number | string });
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
