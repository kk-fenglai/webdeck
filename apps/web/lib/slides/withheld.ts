// What a spreadsheet holds that the company keeps from its customers, and the file as the AI gets it without that. Pure, no DB.
import * as XLSX from "xlsx";
import { sheetsToPrompt, type SheetCells } from "../extract/sheets";
import { cleanText } from "../i18n/errors";
import { isInternalName } from "../knowledge/internal";
import { COL, FIELD_LABEL, internalColumns, isName, modelColumns, modelRank } from "../knowledge/table-header";
import type { SourceFile } from "./sources";

/** A sheet's row by place: the text of its cells ("" when empty), where they are, and which hold a figure. */
type Row = { number: number; text: string[]; address: string[]; figure: boolean[] };
/** One internal column, or one internal line of a sheet that has its names on the left. */
type Internal = { name: string; cells: string[]; headerAt: number; values: number };

/** "2.83", "USD 4.35", "18%", "2.83元/个", "2.5-3". */
const FIGURE = /^(?:\p{Sc}|[a-z]{2,3}\$?)?\s*[-+]?\d[\d,]*(?:\.\d+)?(?:\s*[-~–至]\s*\p{Sc}?\d[\d,]*(?:\.\d+)?)?\s*(?:%|[^\d\s%]{1,6}(?:\s*[/／]\s*[^\d\s]{1,6})?)?$/iu;
/** "9月", "2026", "Q3": figures that name a column. */
const PERIOD = /^(?:(?:19|20)\d\d(?:[-/.年]\d{1,2}月?|年)?|\d{1,2}(?:月份?|季度?|周|日|号)|(?:fy|q|h|w)\s?\d{1,4})$/i;
const HEADER_WORD = /^(?:序号|项目|月份|日期|单位|数量|金额|收入|销售额|备注|售价|报价|币种|产地|区域|部门|客户|(?:no|qty|quantity|amount|revenue|sales|units?|remarks?|notes?|month|date|region)(?![a-z]))/i;
/** "USD", "RMB/pc": what a figure is counted in. COL takes it for the name of a price, which it is only as a header. */
const CURRENCY = /^(?:usd|eur|rmb|[a-z]{0,2}\$)(?:\s*[/／]\s*\S+)?$/i;
/** "EXW", "CIF Hamburg": right beside an internal name it says which cost that is; anywhere else it names a price. */
const TRADE_TERM = /^(?:exw|fob|fca|cif|cip|cfr|cnf|c&f|cpt|dap|ddp|ddu)(?![a-z])(?!.*(?:price|价|\d))/i;
/** The figures of a name, "底价 35", but not those that tell it from others: "2026年成本", "Q3 成本", "成本 100pcs". */
const FIGURE_IN_NAME = /\d+[.,]\d[\d.,]*|(?<!\d|\b(?:q|h|w|fy)\s?)(?!^(?:19|20)\d\d(?!\d))\d+(?!\d|\s*(?:年|月|季|周|日|号|pcs|件|个|台|套))/gi;
const MAX_HEADER = 40;

function readRows(sheet: SheetCells): Row[] {
  const rows = new Map<number, Row>();
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const { r, c } = XLSX.utils.decode_cell(address);
    const row = rows.get(r) ?? { number: r, text: [], address: [], figure: [] };
    const text = (cell.w ?? String(cell.v)).replace(/\s+/g, " ").trim();
    row.text[c] = text;
    row.address[c] = address;
    row.figure[c] = cell.t === "n" ? !PERIOD.test(text) : FIGURE.test(text) && !PERIOD.test(text) && !isInternal(text);
    rows.set(r, row);
  }
  return [...rows.values()].sort((a, b) => a.number - b.number).map((r) => ({ ...r, text: Array.from(r.text, (s) => s ?? "") }));
}

const isInternal = (s: string) => s.length <= MAX_HEADER && isInternalName(s);
const holdsFigure = (name: string) => name.search(FIGURE_IN_NAME) >= 0;
const isHeaderWord = (s: string) => s.length <= MAX_HEADER
  && (HEADER_WORD.test(s) || FIELD_LABEL.test(s) || isName(s) || Object.values(COL).some((re) => re.test(s)) || modelRank(s) >= 0 || isInternalName(s));

/** internalColumns for a row that may be a header. Without a model column, the first column with an ordinary name stands in for it. */
function namesAt(texts: string[][], at: number): Map<number, string> {
  const header = texts[at];
  const { model, code } = header.some((h) => modelRank(h) >= 0) ? modelColumns(header, texts.slice(at + 1, at + 50))
    : { model: header.findIndex((h) => h && !isInternalName(h)), code: -1 };
  return internalColumns(texts, at, (i) => i === model || i === code, model);
}

/**
 * Finds the internal parts of a sheet from the top down. A sheet can hold several tables, tables with no model column,
 * and lists with the names on the left ("成本 | 2.83"), so every row may be a header. In doubt a column is internal and stays so:
 * the person is told, and one click includes it. Only a row that is plainly another header ends one.
 */
function findInternal(sheet: SheetCells): Internal[] {
  const rows = readRows(sheet), texts = rows.map((r) => r.text);
  const all: Internal[] = [];
  const open: (Internal | undefined)[] = [];
  /** The columns that a plain header has named since the last empty row. */
  let named = new Set<number>();
  /** The columns with anything in a row of the table since then: what comes later there is no header, unless its row plainly is one. */
  let used = new Set<number>();
  /** The nearest text in a column above or below a row, in the same table. */
  const beside = (at: number, i: number, step: 1 | -1) => {
    for (let k = at + step; rows[k] && Math.abs(rows[k].number - rows[k - step].number) === 1; k += step) if (rows[k].text[i]) return k;
    return -1;
  };
  const isNameAt = (at: number, i: number) => !rows[at].figure[i] && isHeaderWord(rows[at].text[i]) && !CURRENCY.test(rows[at].text[i]);
  /** A name in the first cell of a row: the names are on the left there. */
  const startsWithName = (at: number) => isNameAt(at, rows[at].text.findIndex(Boolean));
  /**
   * What an internal name keeps of its own line. With the names on the left that is everything up to the next name; the header
   * of a column keeps only the figures right beside it. Where the cells above and below leave that open, it is on the left when
   * its row starts with it or holds a number, or when the next row starts with a name.
   */
  const heldBy = (at: number, i: number, plainHeader: boolean): number[] => {
    const { text, figure, address, number } = rows[at];
    const rest = text.flatMap((s, j) => (s && j > i ? [j] : [])), until = (end: number) => (end < 0 ? rest : rest.slice(0, end));
    const column = until(rest.findIndex((j) => !figure[j])), line = until(rest.findIndex((j) => isNameAt(at, j) && !(j === i + 1 && TRADE_TERM.test(text[j]))));
    const isLineName = (k: number) => isNameAt(k, i) && !TRADE_TERM.test(rows[k].text[i]) && !holdsFigure(rows[k].text[i]);
    const first = i === text.findIndex(Boolean), above = beside(at, i, -1);
    if ((!first && above >= 0 && !isLineName(above)) || (holdsFigure(text[i]) && !startsWithName(at))) return column;
    for (let k = beside(at, i, 1); k >= 0; k = beside(k, i, 1)) {
      if (isLineName(k)) return line;
      if (rows[k].figure[i] || plainHeader) return column;
    }
    const last = rows[at + 1]?.number !== number + 1;
    return first || last || startsWithName(at + 1) || text.some((s, j) => s && sheet.cells[address[j]].t === "n") ? line : column;
  };
  rows.forEach((row, at) => {
    if (at && row.number > rows[at - 1].number + 1) { named = new Set(); used = new Set(); }
    const next = rows[at + 1];
    const filled = row.text.flatMap((s, i) => (s ? [i] : []));
    const words = filled.filter((i) => !row.figure[i]);
    const known = words.filter((i) => isHeaderWord(row.text[i])).length;
    const isHeader = known >= 2 && known * 2 > filled.length;
    // a title or a date above the table has few cells next to the rows that follow
    const isWide = filled.length >= 2 && filled.length * 2 >= Math.max(...rows.slice(at + 1, at + 4).map((r) => r.text.filter(Boolean).length));

    for (const i of words) if (isInternal(row.text[i]) && holdsFigure(row.text[i])) all.push({ name: row.text[i], cells: [row.address[i]], headerAt: at, values: 1 });
    const labels = new Set<number>();
    for (const i of words) {
      if ((named.has(i) && i !== filled[0] && !startsWithName(at)) || next?.figure[i] || !isInternalName(row.text[i])) continue;
      const held = heldBy(at, i, isHeader);
      if (!held.some((j) => row.figure[j] || (/\d/.test(row.text[j]) && !PERIOD.test(row.text[j])))) continue;
      labels.add(i);
      all.push({ name: row.text[i], cells: [i, ...held].map((j) => row.address[j]), headerAt: at, values: held.length });
    }

    const names = words.some((i) => isHeader || !used.has(i) || next?.figure[i]) ? namesAt(texts, at) : new Map<number, string>();
    for (let i = 0; i < Math.max(row.text.length, open.length, next?.text.length ?? 0); i++) {
      const name = labels.has(i) || row.figure[i] ? undefined : names.get(i);
      if (name && (isHeader || (!open[i] && (next?.figure[i] || (!used.has(i) && isWide))))) all.push(open[i] = { name, cells: [], headerAt: at, values: 0 });
      else if (!name && isHeader && row.text[i] && !row.figure[i]) open[i] = undefined;
      const column = open[i];
      if (!column || !row.text[i]) continue;
      column.cells.push(row.address[i]);
      if (column.headerAt !== at) column.values++;
    }
    if (isHeader) for (const i of filled) named.add(i);
    if (isHeader || isWide) for (const i of filled) used.add(i);
  });
  return all.filter((x) => x.values);
}

/** A turn sends the same sheets several times. */
const found = new WeakMap<SheetCells, Internal[]>();
function internalIn(sheet: SheetCells): Internal[] {
  let parts = found.get(sheet);
  if (!parts) found.set(sheet, parts = findInternal(sheet));
  return parts;
}

/** The names of what is internal in these sheets, never a figure, which a name can hold too ("底价 2.83"). */
export const internalNames = (sheets: SheetCells[] | null): string[] =>
  [...new Set((sheets ?? []).flatMap(internalIn).map((x) => cleanText(x.name.replace(FIGURE_IN_NAME, "…"))))];

/**
 * The file as the AI gets it, which is also what its citations are checked against: without what is internal unless the
 * project includes it. The other cells keep their addresses.
 */
export function sentFile(f: SourceFile): Pick<SourceFile, "pages" | "sheets"> {
  if (f.withInternal || !f.sheets?.some((s) => internalIn(s).length)) return f;
  const sheets = f.sheets.map((s) => {
    const out = new Set(internalIn(s).flatMap((x) => x.cells));
    return { ...s, cells: Object.fromEntries(Object.entries(s.cells).filter(([address]) => !out.has(address))) };
  });
  return { sheets, pages: f.pages.map((p) => ({ page: p.page, text: sheets[p.page - 1] ? sheetsToPrompt([sheets[p.page - 1]]) : "" })) };
}
