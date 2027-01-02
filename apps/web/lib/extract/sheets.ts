// Keeps spreadsheet cells (raw value + display text) so numbers can be traced to a cell. Pure, no DB.
import * as XLSX from "xlsx";
import { msg } from "../i18n/errors";
import { MAX_CELLS } from "./read-limits";
import { UnreadableFile } from "./sniff";

export const MAX_SHEET_CELLS = MAX_CELLS;

export type SheetCell = { v: number | string | boolean; w?: string; t: "n" | "s" | "b" | "d" };
export type SheetCells = { name: string; range: string; truncated: boolean; cells: Record<string, SheetCell>; merges?: string[] };

function toCell(c: XLSX.CellObject): SheetCell | null {
  const w = typeof c.w === "string" && c.w !== "" ? c.w : undefined;
  switch (c.t) {
    case "n":
      return typeof c.v === "number" && Number.isFinite(c.v) ? { v: c.v, ...(w ? { w } : {}), t: "n" } : null;
    case "s": {
      const s = String(c.v ?? "").trim();
      return s ? { v: s, ...(w ? { w } : {}), t: "s" } : null;
    }
    case "b":
      return { v: Boolean(c.v), ...(w ? { w } : {}), t: "b" };
    case "d": {
      const text = w ?? (c.v instanceof Date ? c.v.toISOString().slice(0, 10) : String(c.v ?? ""));
      return text ? { v: text, w: text, t: "d" } : null;
    }
    case "e": // "#N/A", "#DIV/0!": the sheet has something there, and says that it is not a number
      return w ? { v: w, w, t: "s" } : null;
    default:
      return null; // "z" stubs are dropped
  }
}

/** A string is the decoded text of a CSV, a tab-separated file or an HTML table; bytes are a workbook. */
export function readSheets(data: Uint8Array | string, maxCells = MAX_SHEET_CELLS): SheetCells[] {
  const wb = XLSX.read(data, { type: typeof data === "string" ? "string" : "array", cellDates: true });
  let budget = maxCells;
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const found: { addr: string; r: number; c: number; cell: SheetCell }[] = [];
    for (const addr of Object.keys(ws)) {
      if (addr[0] === "!") continue;
      const cell = toCell(ws[addr] as XLSX.CellObject);
      if (!cell) continue;
      const { r, c } = XLSX.utils.decode_cell(addr);
      found.push({ addr, r, c, cell });
    }
    found.sort((a, b) => a.r - b.r || a.c - b.c);
    if (found.length > budget) throw new UnreadableFile(msg("file.tooManyCells", { max: maxCells }));
    budget -= found.length;
    const cells: Record<string, SheetCell> = {};
    for (const k of found) cells[k.addr] = k.cell;
    const merges = (ws["!merges"] ?? [])
      .filter((r) => r.e.r > r.s.r || r.e.c > r.s.c)
      .map((r) => XLSX.utils.encode_range(r));
    return { name, range: ws["!ref"] ?? "", truncated: false, cells, ...(merges.length ? { merges } : {}) };
  });
}

/** One line per row, e.g. "A5=9月 | B5=1234.5 | C5=18%"; each sheet starts with its name. */
export function sheetsToPrompt(sheets: SheetCells[]): string {
  return sheets
    .map((s) => {
      const rows = new Map<number, { c: number; text: string }[]>();
      for (const [addr, cell] of Object.entries(s.cells)) {
        const { r, c } = XLSX.utils.decode_cell(addr);
        const list = rows.get(r) ?? [];
        list.push({ c, text: `${addr}=${cell.w ?? String(cell.v)}` });
        rows.set(r, list);
      }
      const lines = [...rows.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, list]) => list.sort((a, b) => a.c - b.c).map((x) => x.text).join(" | "));
      return [`[${s.name}]`, ...lines].join("\n");
    })
    .join("\n\n");
}
