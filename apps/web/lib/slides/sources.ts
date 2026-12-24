// Checks the model's claimed value sources against the real uploaded files and product cards. Pure, no DB.
import { isPercentFraction, percentText, type DeckValue, type ValueSource } from "../../../../packages/deck/src/data";
import type { SheetCells } from "../extract/sheets";
import type { FileKind } from "../db/schema";
import { msg, type Message } from "../i18n/errors";
import { cardFacts, cardLabel, type KnowledgeCard } from "../knowledge/cards";
import { sheetName, type CardFiles } from "../knowledge/source-place";
import { sentFile } from "./withheld";

/** `withInternal`: the project includes the internal columns of this spreadsheet. Without it they are left out (withheld.ts). */
export type SourceFile = { id: string; name?: string; kind?: FileKind; pages: { page: number; text: string }[]; sheets: SheetCells[] | null; withInternal?: boolean };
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
 * the files those cards were read from. `current` are the project's values: a cell the AI was not given keeps the value
 * they already have for it, under whatever name the AI cites it now. Neither the file nor the AI's number is used for that.
 */
export function validateValues(values: DeckValue[], files: SourceFile[], userText = "", cards: KnowledgeCard[] = [], cardFiles: CardFiles = new Map(), current: Record<string, DeckValue> = {}): ValidationResult {
  const out: DeckValue[] = [];
  const dropped: ValidationResult["dropped"] = [];
  const corrected: ValidationResult["corrected"] = [];
  const byId = new Map(files.map((f) => [f.id, sentFile(f)]));
  const cardsById = new Map(cards.map((c) => [c.id, c]));

  for (const withDisplay of values) {
    const { display: _display, ...val } = withDisplay;
    void _display;
    const src = val.source;
    if (src?.kind === "derived") { out.push(val); continue; }
    if (!src) {
      const hasNumber = typeof val.value === "number" || /\d/.test(val.value);
      if (!hasNumber || valueInText(val.value, userText)) out.push(val);
      else dropped.push({ key: val.key, reason: msg("value.unsourced") });
      continue;
    }
    if (src.kind === "card") {
      const card = cardsById.get(src.cardId);
      if (!card) { dropped.push({ key: val.key, reason: msg("value.noCard") }); continue; }
      const fact = cardFacts(card).find((f) => f.field === src.field);
      if (!fact) { dropped.push({ key: val.key, reason: msg("value.noField", { card: cardLabel(card), field: src.field }) }); continue; }
      if (!valueInText(val.value, fact.text)) { dropped.push({ key: val.key, reason: msg("value.notOnCard", { card: cardLabel(card) }) }); continue; }
      const { file, page } = fact;
      const sheet = fact.fileId ? sheetName(cardFiles.get(fact.fileId), page) : undefined;
      out.push({ ...val, source: { kind: "card", cardId: card.id, field: fact.field, card: cardLabel(card), ...(file ? { file } : {}), ...(page ? { page } : {}), ...(sheet ? { sheet } : {}) } });
      continue;
    }
    const file = byId.get(src.fileId);
    if (!file) { dropped.push({ key: val.key, reason: msg("value.noFile") }); continue; }

    if (src.kind === "cell") {
      const sheet = file.sheets?.find((s) => s.name === src.sheet);
      if (!sheet) { dropped.push({ key: val.key, reason: msg("value.noSheet", { sheet: src.sheet }) }); continue; }
      const cell = sheet.cells[src.cell];
      if (!cell) {
        const withheld = files.find((f) => f.id === src.fileId)?.sheets?.find((s) => s.name === src.sheet)?.cells[src.cell];
        const old = withheld && valueOfCell(current, src, val.key);
        if (!old) dropped.push({ key: val.key, reason: withheld ? msg("value.withheld") : msg("value.noCell", { sheet: src.sheet, cell: src.cell }) });
        // under its own name the merge keeps it, edited or not
        else if (old.key !== val.key) out.push({ ...old, key: val.key, label: val.label });
        continue;
      }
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
    if (!page) { dropped.push({ key: val.key, reason: msg("value.noPage", { n: src.page }) }); continue; }
    const quote = squash(src.quote);
    if (!quote) { dropped.push({ key: val.key, reason: msg("value.noQuote") }); continue; }
    if (!squash(page.text).includes(quote)) { dropped.push({ key: val.key, reason: msg("value.quoteNotFound") }); continue; }
    if (!valueInQuote(val.value, quote)) { dropped.push({ key: val.key, reason: msg("value.notInQuote") }); continue; }
    out.push(val);
  }
  return { values: out, dropped, corrected };
}

/** The project's value for a cell: the one named `key` if it is, else one changed by hand before the others. */
function valueOfCell(current: Record<string, DeckValue>, at: Extract<ValueSource, { kind: "cell" }>, key: string): DeckValue | undefined {
  const same = Object.values(current).filter(({ source: s }) => s?.kind === "cell" && s.fileId === at.fileId && s.sheet === at.sheet && s.cell === at.cell);
  return same.find((v) => v.key === key) ?? same.find((v) => v.edited) ?? same[0];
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
