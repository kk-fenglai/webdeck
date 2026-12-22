// Checks the model's claimed value sources against the real uploaded files and product cards. Pure, no DB.
import { isPercentFraction, percentText, type DeckValue } from "../../../../packages/deck/src/data";
import type { SheetCells } from "../extract/sheets";
import type { FileKind } from "../db/schema";
import { msg, type Message } from "../i18n/core";
import { cardFacts, cardLabel, type KnowledgeCard } from "../knowledge/cards";
import { sheetName, type CardFiles } from "../knowledge/source-place";

export type SourceFile = { id: string; name?: string; kind?: FileKind; pages: { page: number; text: string }[]; sheets: SheetCells[] | null };
export type ValidationResult = {
  values: DeckValue[];
  dropped: { key: string; reason: Message }[];
  corrected: { key: string; from: unknown; to: unknown }[];
};

const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const sameNumber = (a: number, b: number) => close(a, b, 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
const squash = (s: string) => s.replace(/\s+/g, "");

/**
 * `userText` is everything the employee wrote in this conversation: a value with no source is kept only when
 * it appears there. The model's `display` is never trusted: it is dropped from every value, and a percent
 * cell gets its display from the cell itself. `cards` are the company's reviewed cards: a value that cites any other
 * is dropped, and one that cites these gets the names of its card and file from the card, and of its sheet from `cardFiles`,
 * the files those cards were read from.
 */
export function validateValues(values: DeckValue[], files: SourceFile[], userText = "", cards: KnowledgeCard[] = [], cardFiles: CardFiles = new Map()): ValidationResult {
  const out: DeckValue[] = [];
  const dropped: ValidationResult["dropped"] = [];
  const corrected: ValidationResult["corrected"] = [];
  const byId = new Map(files.map((f) => [f.id, f]));
  const cardsById = new Map(cards.map((c) => [c.id, c]));

  for (const withDisplay of values) {
    const { display: _display, ...val } = withDisplay;
    void _display;
    const src = val.source;
    if (src?.kind === "derived") { out.push(val); continue; }
    if (!src) {
      const hasNumber = typeof val.value === "number" || /\d/.test(val.value);
      if (!hasNumber || valueInText(val.value, userText)) out.push(val);
      else dropped.push({ key: val.key, reason: msg("没有来源文件，对话里也没有这个数") });
      continue;
    }
    if (src.kind === "card") {
      const card = cardsById.get(src.cardId);
      if (!card) { dropped.push({ key: val.key, reason: msg("知识库里没有这张已审核的卡片") }); continue; }
      const fact = cardFacts(card).find((f) => f.field === src.field);
      if (!fact) { dropped.push({ key: val.key, reason: msg("卡片「{card}」没有 {field} 这一项", { card: cardLabel(card), field: src.field }) }); continue; }
      if (!valueInText(val.value, fact.text)) { dropped.push({ key: val.key, reason: msg("数值不在卡片「{card}」的这一项里", { card: cardLabel(card) }) }); continue; }
      const { file, page } = fact;
      const sheet = fact.fileId ? sheetName(cardFiles.get(fact.fileId), page) : undefined;
      out.push({ ...val, source: { kind: "card", cardId: card.id, field: fact.field, card: cardLabel(card), ...(file ? { file } : {}), ...(page ? { page } : {}), ...(sheet ? { sheet } : {}) } });
      continue;
    }
    const file = byId.get(src.fileId);
    if (!file) { dropped.push({ key: val.key, reason: msg("来源文件不存在") }); continue; }

    if (src.kind === "cell") {
      const sheet = file.sheets?.find((s) => s.name === src.sheet);
      if (!sheet) { dropped.push({ key: val.key, reason: msg("找不到工作表 {sheet}", { sheet: src.sheet }) }); continue; }
      const cell = sheet.cells[src.cell];
      if (!cell) { dropped.push({ key: val.key, reason: msg("工作表 {sheet} 没有单元格 {cell}", { sheet: src.sheet, cell: src.cell }) }); continue; }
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
    if (!page) { dropped.push({ key: val.key, reason: msg("第 {n} 页不存在", { n: src.page }) }); continue; }
    const quote = squash(src.quote);
    if (!quote) { dropped.push({ key: val.key, reason: msg("引用原文为空") }); continue; }
    if (!squash(page.text).includes(quote)) { dropped.push({ key: val.key, reason: msg("引用原文不在该页中") }); continue; }
    if (!valueInQuote(val.value, quote)) { dropped.push({ key: val.key, reason: msg("数值不在引用原文中") }); continue; }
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

/** Raw text keeps "2026 12" as two numbers; the squashed copy matches text values typed with spaces. */
const valueInText = (value: number | string, text: string) => valueInQuote(value, text) || valueInQuote(value, squash(text));

function valueInQuote(value: number | string, quote: string): boolean {
  if (typeof value === "string") {
    const text = squash(value);
    if (/^-?\d[\d,]*(?:\.\d+)?$/.test(text)) return numbersIn(quote).some((n) => sameNumber(n, Number(text.replace(/,/g, ""))));
    return quote.includes(text);
  }
  return numbersIn(quote).some((n) => sameNumber(n, value));
}
