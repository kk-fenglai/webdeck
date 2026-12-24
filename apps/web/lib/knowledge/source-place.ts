// Where in a file a value was read, in words: a page, or a sheet of a spreadsheet. Pure, no DB.
import type { FileKind, PageText } from "../db/schema";
import { kindFromName } from "../extract/formats";
import type { T } from "../i18n/core";

type FilePages = { kind: FileKind; pages: PageText[] };
/** Files that product cards were read from, by id. */
export type CardFiles = Map<string, FilePages>;

/** The name of the sheet stored as page `page`. A CSV has none: the reader calls its only table "Sheet1", which its owner never sees. */
export function sheetName(file: FilePages | undefined, page: number | undefined): string | undefined {
  return file?.kind === "xlsx" ? file.pages.find((p) => p.page === page)?.label : undefined;
}

/**
 * "工作表「报价」", "第 3 页", or null when the file name says it all, as for a CSV. Saved values know their file by name
 * only, so without `kind` the extension tells what the file is.
 */
export function sourcePlace(t: T, src: { file: string; kind?: FileKind; page?: number; sheet?: string }): string | null {
  const kind = src.kind ?? kindFromName(src.file);
  if (kind === "csv") return null;
  if (src.sheet) return t("工作表「{name}」", { name: src.sheet });
  if (!src.page) return null;
  return kind === "xlsx" ? t("第 {n} 个工作表", { n: src.page }) : t("第 {n} 页@source", { n: src.page });
}
