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
const MAX_HEADER = 40;

function readRows(sheet: SheetCells): Row[] {
  const rows = new Map<number, Row>();
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const { r, c } = XLSX.utils.decode_cell(address);
    const row = rows.get(r) ?? { number: r, text: [], address: [], figure: [] };
    const text = (cell.w ?? String(cell.v)).replace(/\s+/g, " ").trim();
    row.text[c] = text;
    row.address[c] = address;
    row.figure[c] = !PERIOD.test(text) && (cell.t === "n" || FIGURE.test(text));
    rows.set(r, row);
  }
  return [...rows.values()].sort((a, b) => a.number - b.number).map((r) => ({ ...r, text: Array.from(r.text, (s) => s ?? "") }));
}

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
  rows.forEach((row, at) => {
    if (at && row.number > rows[at - 1].number + 1) { named = new Set(); used = new Set(); }
    const next = rows[at + 1];
    const filled = row.text.flatMap((s, i) => (s ? [i] : []));
    const words = filled.filter((i) => !row.figure[i]);
    const known = words.filter((i) => isHeaderWord(row.text[i])).length;
    const isHeader = known >= 2 && known * 2 > filled.length;
    // a title or a date above the table has few cells next to the rows that follow
    const isWide = filled.length >= 2 && filled.length * 2 >= Math.max(...rows.slice(at + 1, at + 4).map((r) => r.text.filter(Boolean).length));

    const labels = new Set<number>();
    for (const i of words) {
      if ((named.has(i) && i !== filled[0]) || next?.figure[i] || !isInternalName(row.text[i])) continue;
      const rest = filled.filter((j) => j > i), end = rest.findIndex((j) => !row.figure[j]);
      const figures = end < 0 ? rest : rest.slice(0, end);
      if (!figures.length) continue;
      labels.add(i);
      all.push({ name: row.text[i], cells: [i, ...figures].map((j) => row.address[j]), headerAt: at, values: figures.length });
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
  [...new Set((sheets ?? []).flatMap(internalIn).map((x) => cleanText(x.name.replace(/\d+[.,]\d[\d.,]*/g, "…"))))];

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
