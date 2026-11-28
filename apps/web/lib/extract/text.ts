// Turns an uploaded file into per-page plain text. Pure functions, no DB.
import type { FileKind, PageText } from "@/lib/db/schema";
import type JSZip from "jszip";
import type { SheetCells } from "./sheets";
import { extOf } from "./formats";
import { exportFromIwork, imageMime, passwordProtected, sniff, UnreadableFile, type ImageMime, type Sniffed } from "./sniff";

export type { ImageMime };

export { kindFromName } from "./formats";
export { UnreadableFile } from "./sniff";

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/**
 * A picture found in an uploaded file. Its id is the one its marker in the page text carries. pdfPage is set when the
 * picture is a whole PDF page rendered: a scanned page is to be transcribed, any other is looked at for its figures.
 */
export type DocImage = { id: number; mime: ImageMime; data: Uint8Array; pdfPage?: { number: number; scanned: boolean } };
/** Smaller pictures are icons and bullets. */
export const MIN_IMAGE_BYTES = 3 * 1024;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGES_PER_FILE = 20;

// Private-use characters, which document text does not carry; fillImages strips any that do turn up.
const MARK_OPEN = "\uE000", MARK_CLOSE = "\uE001", MARK_SCAN = "\uE002";
const MARK_CHAR = /[\uE000-\uE002]/;
const MARK_CHARS = /[\uE000-\uE002]/g;
const MARKER = /\uE000(\d+)\uE001/g;
const SCAN_PAGE = /^\uE002(\d+)\uE001$/;
export const imageMarker = (id: number) => `${MARK_OPEN}${id}${MARK_CLOSE}`;
/** The whole text of a scanned page until fillImages puts the page's transcription in its place. */
export const scanMarker = (id: number) => `${MARK_SCAN}${id}${MARK_CLOSE}`;

/** Text only: pictures are dropped. */
export async function extractPages(data: Uint8Array, name: string): Promise<PageText[]> {
  return fillImages((await extractContent(data, name)).pages, new Map());
}

type Extracted = { pages: PageText[]; images: DocImage[] };
export type Content = Extracted & {
  /** What the bytes are, whatever the file is called. */
  kind: FileKind;
  /** Spreadsheet cells, null for every other kind. */
  sheets: SheetCells[] | null;
  /** PDF pages that gave no text and were not rendered either. */
  unreadPages: number[];
};

/**
 * Reads a file by what its bytes are. A page's text holds a marker where each picture sits, so the pages must go
 * through readablePages or fillImages before they are stored or shown. Throws UnreadableFile, whose message is for
 * the person who uploaded the file, when the file cannot be turned into text.
 */
export async function extractContent(data: Uint8Array, name: string): Promise<Content> {
  try {
    return await read(await sniff(data, name), data, name);
  } catch (e) {
    if (e instanceof UnreadableFile) throw e;
    if (/password|encrypt/i.test((e as Error)?.message ?? "")) throw passwordProtected();
    throw new UnreadableFile("文件打不开，可能已损坏，或者内容和扩展名不符", { cause: e });
  }
}

async function read(file: Sniffed, data: Uint8Array, name: string): Promise<Content> {
  const text = (kind: FileKind, got: Extracted): Content => ({ kind, sheets: null, unreadPages: [], ...got });
  const words = (kind: FileKind, pages: PageText[]) => text(kind, { pages, images: [] });
  switch (file.format) {
    case "pdf": return { kind: "pdf", sheets: null, ...(await (await import("./pdf")).pdfContent(data)) };
    case "sheet": return { kind: "xlsx", images: [], unreadPages: [], ...(await sheetContent(data).catch((e) => { throw extOf(name) === "numbers" ? exportFromIwork("numbers") : e; })) };
    case "csv": return { kind: ["csv", "tsv"].includes(extOf(name)) ? "csv" : "xlsx", images: [], unreadPages: [], ...(await sheetContent(file.text)) };
    case "image": {
      if (data.length > MAX_IMAGE_BYTES) throw new UnreadableFile("图片超过 4MB，请压缩后再上传");
      return text("image", { pages: [{ page: 1, text: imageMarker(1) }], images: [{ id: 1, mime: file.mime, data }] });
    }
    case "docx": return text("docx", await docxPages(file.zip));
    case "pptx": return text("pptx", await pptxPages(file.zip));
    case "odt": case "odp": {
      const collector = imageCollector();
      const pages = await (await import("./opendoc")).odfPages(file.zip, file.format === "odp", collector);
      return text(file.format === "odp" ? "pptx" : "docx", { pages, images: collector.images });
    }
    case "epub": return words("text", await (await import("./opendoc")).epubPages(file.zip));
    case "doc": return words("docx", textPages((await import("./legacy")).docText(file.cfb), name));
    case "ppt": return words("pptx", (await import("./legacy")).pptSlides(file.cfb).map((s, i) => ({ page: i + 1, text: normalize(s) })).filter((p) => p.text));
    case "rtf": return words("docx", textPages((await import("./legacy")).rtfText(data), name));
    case "html": return words("text", textPages(htmlText(file.text), name));
    case "text": return words("text", textPages(file.text, name));
  }
}

/**
 * The pages to store: each description where its picture sits, each scanned page as its transcription. A file that
 * gives nothing throws, so it is stored as failed and not as an empty success. Scanned pages that were not read are
 * named in a last entry, so whoever writes from these pages knows the text is incomplete.
 */
export function readablePages({ pages, images, unreadPages }: Pick<Content, "pages" | "images" | "unreadPages">, descriptions: Map<number, string>): PageText[] {
  const filled = fillImages(pages, descriptions);
  const missed = [...unreadPages, ...images.flatMap((i) => (i.pdfPage?.scanned && !descriptions.has(i.id) ? [i.pdfPage.number] : []))].sort((a, b) => a - b);
  if (!filled.length) throw new UnreadableFile(images.length || missed.length ? "文件里只有图片或扫描页，没有读出文字" : "文件里没有读到文字");
  if (missed.length) filled.push({ page: missed[0], text: `（第 ${pageRanges(missed)} 页是扫描页或空白页，没有读出来）` });
  return filled;
}

/** [3, 4, 5, 9] → "3–5、9" */
function pageRanges(sorted: number[]): string {
  const runs: [number, number][] = [];
  for (const n of sorted) {
    const last = runs.at(-1);
    if (last && n <= last[1] + 1) last[1] = n; else runs.push([n, n]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join("、");
}

/** Puts each description where its picture sits, as a line "[图片：…]", and removes the markers that have none. */
export function fillImages(pages: PageText[], descriptions: Map<number, string>): PageText[] {
  return pages.flatMap((page) => {
    if (!MARK_CHAR.test(page.text)) return [page];
    const scan = page.text.match(SCAN_PAGE);
    if (scan) {
      const transcript = normalize((descriptions.get(Number(scan[1])) ?? "").replace(MARK_CHARS, ""));
      return transcript ? [{ ...page, text: transcript }] : [];
    }
    const text = page.text.split("\n").flatMap((line) => {
      if (!MARK_CHAR.test(line)) return [line];
      const filled = line
        .replace(MARKER, (_, id: string) => {
          const d = descriptions.get(Number(id))?.replace(/\s+/g, " ").trim();
          return d ? ` [图片：${d}] ` : " ";
        })
        .replace(MARK_CHARS, "").replace(/ {2,}/g, " ").trim();
      return filled ? [filled] : [];
    }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return text ? [{ ...page, text }] : [];
  });
}

/** What a vision model's reply says about a picture; null when it says nothing usable. */
export function imageDescription(reply: string): string | null {
  const t = reply.trim();
  // DeepSeek models that cannot see put this text in place of the picture and answer about it.
  if (!t || t.includes("[Unsupported Image]") || /^SKIP\b/i.test(t)) return null;
  return t;
}

/** Hands out image ids for one file: the same part gets the same id, a part that is not a usable picture gets null. */
export function imageCollector() {
  const images: DocImage[] = [];
  const ids = new Map<string, number | null>();
  async function collect(key: string, load: () => Promise<Uint8Array | undefined>): Promise<number | null> {
    if (ids.has(key)) return ids.get(key)!;
    let id: number | null = null;
    if (images.length < MAX_IMAGES_PER_FILE) {
      const data = await load();
      const mime = data && data.length >= MIN_IMAGE_BYTES && data.length <= MAX_IMAGE_BYTES ? imageMime(data) : null;
      if (data && mime) { id = images.length + 1; images.push({ id, mime, data }); }
    }
    ids.set(key, id);
    return id;
  }
  return { images, collect };
}
export type Collector = ReturnType<typeof imageCollector>;

async function sheetContent(data: Uint8Array | string): Promise<{ pages: PageText[]; sheets: SheetCells[] }> {
  const { readSheets, sheetsToPrompt } = await import("./sheets");
  const sheets = readSheets(data);
  const pages = sheets
    .map((sheet, i) => ({ page: i + 1, label: sheet.name, text: Object.keys(sheet.cells).length ? normalize(sheetsToPrompt([sheet])) : "" }))
    .filter((p) => p.text.length > 0);
  return { pages, sheets };
}

async function pptxPages(zip: JSZip): Promise<Extracted> {
  const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  const collector = imageCollector();
  const pages: PageText[] = [];
  for (const n of names) {
    const xml = await markImages(zip, n, await zip.file(n)!.async("string"), "a", collector);
    const text = xmlText(xml, /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g, /<\/a:p>/g);
    if (text) pages.push({ page: num(n), text });
  }
  return { pages, images: collector.images };
  function num(s: string) { return parseInt(s.match(/slide(\d+)/)?.[1] ?? "0", 10); }
}

async function docxPages(zip: JSZip): Promise<Extracted> {
  const part = "word/document.xml";
  const raw = await zip.file(part)?.async("string");
  if (!raw) return { pages: [], images: [] };
  const collector = imageCollector();
  const xml = await markImages(zip, part, raw, "w", collector);
  const text = xmlText(xml, /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g, /<\/w:p>/g);
  return { pages: textPages(text, "docx"), images: collector.images };
}

// DrawingML pictures (a:blip) and the older VML ones (v:imagedata).
const IMAGE_REF = /<(?:a:blip\b[^>]*?\br:embed|v:imagedata\b[^>]*?\br:id)="([^"]+)"[^>]*>/g;

/**
 * Replaces each picture reference in a part's XML with a paragraph of its own holding the picture's marker, which
 * xmlText then reads as a line of text. A picture referenced again in the same part is marked once: Word writes a
 * drawing and a VML fallback for the same picture.
 */
async function markImages(zip: JSZip, part: string, xml: string, ns: "w" | "a", { collect }: Collector): Promise<string> {
  const clean = xml.replace(MARK_CHARS, "");
  const refs = [...clean.matchAll(IMAGE_REF)];
  if (!refs.length) return clean;
  const targets = await partTargets(zip, part);
  const marked = new Set<number>();
  const marks: string[] = [];
  for (const [, rid] of refs) {
    const target = targets.get(rid);
    const id = target ? await collect(target, async () => zip.file(target)?.async("uint8array")) : null;
    if (id === null || marked.has(id)) { marks.push(""); continue; }
    marked.add(id);
    marks.push(`</${ns}:p><${ns}:t>${imageMarker(id)}</${ns}:t></${ns}:p>`);
  }
  let i = 0;
  return clean.replace(IMAGE_REF, () => marks[i++]);
}

/** Relationship id → zip path, for the internal targets of one part ("word/document.xml" → "word/_rels/document.xml.rels"). */
async function partTargets(zip: JSZip, part: string): Promise<Map<string, string>> {
  const cut = part.lastIndexOf("/");
  const dir = part.slice(0, cut);
  const rels = await zip.file(`${dir}/_rels/${part.slice(cut + 1)}.rels`)?.async("string");
  const out = new Map<string, string>();
  for (const [tag] of (rels ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const attr = (name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
    const id = attr("Id"), target = attr("Target");
    if (!id || !target || attr("TargetMode") === "External") continue;
    const path: string[] = [];
    for (const seg of (target.startsWith("/") ? target : `${dir}/${target}`).split("/")) {
      if (seg === "..") path.pop(); else if (seg && seg !== ".") path.push(seg);
    }
    out.set(id, decode(path.join("/")));
  }
  return out;
}

/** Split long plain text into ~3000-char pseudo-pages so sources still point somewhere. */
export function textPages(text: string, _name: string): PageText[] {
  const t = normalize(text);
  if (!t) return [];
  const pages: PageText[] = [];
  const paras = t.split(/\n{2,}/);
  let cur = "";
  for (const p of paras) {
    if ((cur + "\n\n" + p).length > 3000 && cur) { pages.push({ page: pages.length + 1, text: cur }); cur = p; }
    else cur = cur ? cur + "\n\n" + p : p;
  }
  if (cur) pages.push({ page: pages.length + 1, text: cur });
  return pages;
}

export async function fetchUrlPages(url: string): Promise<{ title: string; pages: PageText[] }> {
  const r = await fetch(url, { headers: { "user-agent": "WebDeckBot/1.0 (+https://webdeck.dev)" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const html = await r.text();
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? url).trim();
  return { title, pages: textPages(htmlText(html), url) };
}

/** What a reader sees of an HTML page, without its scripts, styles and navigation. */
export function htmlText(html: string): string {
  const body = html.replace(/<(script|style|nav|footer|head)\b[\s\S]*?<\/\1>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  return decode(body.replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]+>/g, " "));
}

function xmlText(xml: string, runRe: RegExp, paraRe: RegExp) {
  const withBreaks = xml.replace(paraRe, "\n");
  const parts: string[] = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(runRe.source, "g");
  let last = 0;
  while ((m = re.exec(withBreaks))) {
    const between = withBreaks.slice(last, m.index);
    if (between.includes("\n")) parts.push("\n");
    parts.push(decode(m[1]));
    last = re.lastIndex;
  }
  return normalize(parts.join(" "));
}

export { decode as decodeEntities };
function decode(s: string) {
  return s.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[e.toLowerCase()] ?? m;
  });
}
export function normalize(s: string) { return s.replace(/\r/g, "").replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim(); }
