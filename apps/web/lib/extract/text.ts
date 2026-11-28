// Turns an uploaded file into per-page plain text. Pure functions, no DB.
import type { FileKind, PageText } from "@/lib/db/schema";
import type JSZip from "jszip";
import type { SheetCells } from "./sheets";

export function kindFromName(name: string, mime?: string | null): FileKind {
  const ext = (name.split(".").pop() ?? "").toLowerCase();
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (["xlsx", "xls", "xlsm"].includes(ext)) return "xlsx";
  if (ext === "csv") return "csv";
  if (ext === "pptx") return "pptx";
  if (ext === "docx") return "docx";
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext) || mime?.startsWith("image/")) return "image";
  return "text";
}

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export type ImageMime = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
/** A picture found in an uploaded file. Its id is the one its marker in the page text carries. */
export type DocImage = { id: number; mime: ImageMime; data: Uint8Array };
/** Smaller pictures are icons and bullets. */
export const MIN_IMAGE_BYTES = 3 * 1024;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGES_PER_FILE = 20;

// Private-use characters, which document text does not carry; fillImages strips any that do turn up.
const MARK_OPEN = "\uE000", MARK_CLOSE = "\uE001";
const MARK_CHAR = /[\uE000\uE001]/;
const MARK_CHARS = /[\uE000\uE001]/g;
const MARKER = /\uE000(\d+)\uE001/g;
const imageMarker = (id: number) => `${MARK_OPEN}${id}${MARK_CLOSE}`;

/** Text only: pictures are dropped. */
export async function extractPages(kind: FileKind, data: Uint8Array, name: string): Promise<PageText[]> {
  return fillImages((await extractContent(kind, data, name)).pages, new Map());
}

type Extracted = { pages: PageText[]; images: DocImage[] };

/**
 * Pages, spreadsheet cells (null for every other kind) and pictures. A page's text holds a marker where each picture
 * sits, so the pages must go through fillImages before they are stored or shown.
 */
export async function extractContent(kind: FileKind, data: Uint8Array, name: string): Promise<Extracted & { sheets: SheetCells[] | null }> {
  if (kind === "xlsx" || kind === "csv") return { ...(await sheetContent(data, kind === "csv")), images: [] };
  return { ...(await extractTextPages(kind, data, name)), sheets: null };
}

/** Puts each description where its picture sits, as a line "[图片：…]", and removes the markers that have none. */
export function fillImages(pages: PageText[], descriptions: Map<number, string>): PageText[] {
  return pages.flatMap((page) => {
    if (!MARK_CHAR.test(page.text)) return [page];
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

function imageMime(d: Uint8Array): ImageMime | null {
  const starts = (bytes: number[], at = 0) => bytes.every((b, i) => d[at + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Hands out image ids for one file: the same part gets the same id, a part that is not a usable picture gets null. */
function imageCollector() {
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
type Collector = ReturnType<typeof imageCollector>;

async function extractTextPages(kind: FileKind, data: Uint8Array, name: string): Promise<Extracted> {
  switch (kind) {
    case "pdf": return { pages: await pdfPages(data), images: [] };
    case "pptx": return pptxPages(data);
    case "docx": return docxPages(data);
    case "image": {
      const { images, collect } = imageCollector();
      const id = await collect(name, async () => data);
      return { pages: id === null ? [] : [{ page: 1, text: imageMarker(id) }], images };
    }
    default: return { pages: textPages(new TextDecoder().decode(data), name), images: [] };
  }
}

async function pdfPages(data: Uint8Array): Promise<PageText[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { text } = await extractText(pdf, { mergePages: false });
  return (text as string[]).map((t, i) => ({ page: i + 1, text: normalize(t) })).filter((p) => p.text.length > 0);
}

async function sheetContent(data: Uint8Array, csv: boolean): Promise<{ pages: PageText[]; sheets: SheetCells[] }> {
  const { readSheets, sheetsToPrompt } = await import("./sheets");
  const sheets = readSheets(data, csv);
  const pages = sheets
    .map((sheet, i) => ({ page: i + 1, label: sheet.name, text: Object.keys(sheet.cells).length ? normalize(sheetsToPrompt([sheet])) : "" }))
    .filter((p) => p.text.length > 0);
  return { pages, sheets };
}

async function pptxPages(data: Uint8Array): Promise<Extracted> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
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

async function docxPages(data: Uint8Array): Promise<Extracted> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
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
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<nav[\s\S]*?<\/nav>/gi, "").replace(/<footer[\s\S]*?<\/footer>/gi, "");
  const text = decode(body.replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]+>/g, " "));
  return { title, pages: textPages(text, url) };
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

function decode(s: string) {
  return s.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[e.toLowerCase()] ?? m;
  });
}
function normalize(s: string) { return s.replace(/\r/g, "").replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim(); }
