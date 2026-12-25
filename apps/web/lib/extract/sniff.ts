// Tells what an uploaded file is from its bytes. The name only settles what the bytes leave open.
import type JSZip from "jszip";
import type { CFB$Container } from "cfb";
import { UserError } from "@/lib/errors";
import { extOf } from "./formats";
import { msg } from "@/lib/i18n/errors";

/** A file the extractor cannot turn into text. Its reason is shown to the person who uploaded it. */
export class UnreadableFile extends UserError {}

export const passwordProtected = () => new UnreadableFile(msg("file.password"));
export const unsupported = (name: string) => {
  const ext = extOf(name);
  return new UnreadableFile(/^[a-z0-9]{1,10}$/.test(ext) ? msg("file.unsupported", { ext }) : msg("file.unknownFormat"));
};

export type ImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export type Sniffed =
  | { format: "pdf" | "rtf" }
  /** `data` is there when the file had to be completed before it can be read. */
  | { format: "sheet"; data?: Uint8Array }
  | { format: "image"; mime: ImageMime }
  | { format: "docx" | "pptx" | "odt" | "odp" | "epub"; zip: JSZip }
  | { format: "doc" | "ppt"; cfb: CFB$Container }
  | { format: "csv" | "html" | "text"; text: string };

const starts = (d: Uint8Array, bytes: number[], at = 0) => bytes.every((b, i) => d[at + i] === b);

export function imageMime(d: Uint8Array): ImageMime | null {
  if (starts(d, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (starts(d, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(d, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (starts(d, [0x52, 0x49, 0x46, 0x46]) && starts(d, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

const SHEET_EXTS = new Set(["xlsx", "xlsm", "xlsb", "xls", "et", "ett", "ods", "numbers", "csv", "tsv"]);
/** Apple's formats are not read, apart from the Numbers files SheetJS understands. The way out is to export. */
const IWORK = { pages: "file.pages", key: "file.key", numbers: "file.numbers" } as const;
export const exportFromIwork = (ext: keyof typeof IWORK) => new UnreadableFile(msg(IWORK[ext]));

export async function sniff(data: Uint8Array, name: string): Promise<Sniffed> {
  const mime = imageMime(data);
  if (mime) return { format: "image", mime };
  // a PDF may carry a few bytes before its header
  if (latin1(data.subarray(0, 1024)).includes("%PDF-")) return { format: "pdf" };
  if (starts(data, [0x50, 0x4b, 0x03, 0x04])) return sniffZip(data, name);
  if (starts(data, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return sniffOle(data, name);
  if (latin1(data.subarray(0, 5)) === "{\\rtf") return { format: "rtf" };

  const text = decodeText(data);
  if (text === null) throw unsupported(name);
  const ext = extOf(name);
  // an ".xls" that holds an HTML table or tab-separated text is what many systems export
  if (SHEET_EXTS.has(ext)) return { format: "csv", text };
  if (["html", "htm", "xhtml"].includes(ext) || /^\s*(<!doctype html|<html[\s>])/i.test(text)) return { format: "html", text };
  return { format: "text", text };
}

async function sniffZip(data: Uint8Array, name: string): Promise<Sniffed> {
  const zip = await (await import("jszip")).default.loadAsync(data);
  const has = (prefix: string) => Object.keys(zip.files).some((n) => n.startsWith(prefix));
  if (zip.file("word/document.xml")) return { format: "docx", zip };
  if (has("ppt/slides/")) return { format: "pptx", zip };
  if (has("xl/workbook")) return { format: "sheet" };
  const type = (await zip.file("mimetype")?.async("string"))?.trim() ?? "";
  if (type === "application/epub+zip") return { format: "epub", zip };
  if (type.startsWith("application/vnd.oasis.opendocument.")) {
    const odf = type.slice("application/vnd.oasis.opendocument.".length);
    if (odf.startsWith("spreadsheet")) {
      if (zip.file("styles.xml")) return { format: "sheet" };
      // the format lets a file leave its styles out, and SheetJS does not; DEFLATE takes over what is packed already as it is
      zip.file("styles.xml", "<office:document-styles/>");
      return { format: "sheet", data: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }) };
    }
    if (odf.startsWith("text")) return { format: "odt", zip };
    if (odf.startsWith("presentation")) return { format: "odp", zip };
    throw unsupported(name);
  }
  const ext = extOf(name);
  if (ext === "numbers" && has("Index/")) return { format: "sheet" };
  if (ext === "pages" || ext === "key" || ext === "numbers") throw exportFromIwork(ext);
  if (ext === "zip") throw new UnreadableFile(msg("file.archive"));
  throw unsupported(name);
}

async function sniffOle(data: Uint8Array, name: string): Promise<Sniffed> {
  const CFB = await import("cfb");
  const cfb = CFB.read(data, { type: "buffer" });
  const top = new Set(cfb.FullPaths.map((p) => p.split("/")).filter((p) => p.length === 2).map((p) => p[1]));
  const has = (stream: string) => top.has(stream);
  // an encrypted docx, xlsx or pptx is an OLE file that wraps the real one
  if (has("EncryptedPackage")) throw passwordProtected();
  if (has("WordDocument")) return { format: "doc", cfb };
  if (has("PowerPoint Document")) return { format: "ppt", cfb };
  if (has("Workbook") || has("Book")) return { format: "sheet" };
  throw unsupported(name);
}

const latin1 = (d: Uint8Array) => String.fromCharCode(...d);

/** Control characters that text files do not carry. Tab, line breaks, form feed and escape (coloured logs) are text. */
const BINARY_CHARS = /[\u0000-\u0008\u000b\u000e-\u001a\u001c-\u001f]/g;

/**
 * The text a file holds, or null when its bytes are not text. Windows writes UTF-16 with a byte-order mark, and
 * Chinese Windows writes everything else in GBK, which gb18030 covers.
 */
export function decodeText(data: Uint8Array): string | null {
  const bom = starts(data, [0xef, 0xbb, 0xbf]) ? "utf-8" : starts(data, [0xff, 0xfe]) ? "utf-16le" : starts(data, [0xfe, 0xff]) ? "utf-16be" : null;
  for (const encoding of bom ? [bom] : ["utf-8", "gb18030"]) {
    let text: string;
    try { text = new TextDecoder(encoding, { fatal: true }).decode(data); } catch { continue; }
    if (text.includes("\0")) return null;
    return (text.match(BINARY_CHARS)?.length ?? 0) > text.length / 200 ? null : text;
  }
  return null;
}
