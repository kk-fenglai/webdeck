// Text from the binary Office formats (.doc, .ppt and their WPS twins .wps, .dps) and from RTF. Pure, no DB.
import * as CFB from "cfb";
import { passwordProtected, UnreadableFile } from "./sniff";
import { msg } from "@/lib/i18n/errors";

function stream(cfb: CFB.CFB$Container, name: string): DataView | null {
  const entry = CFB.find(cfb, `/${name}`);
  if (!entry?.content) return null;
  const bytes = Uint8Array.from(entry.content as ArrayLike<number>);
  return new DataView(bytes.buffer);
}

const bytesOf = (v: DataView, from: number, to: number) => new Uint8Array(v.buffer, from, Math.max(0, Math.min(to, v.byteLength) - from));
const utf16 = (v: DataView, from: number, to: number) => new TextDecoder("utf-16le").decode(bytesOf(v, from, to));
/** One character per byte. TextDecoder's "latin1" is windows-1252, which is not that. */
function byteChars(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/**
 * The body of a Word 97-2003 document, then its footnotes, endnotes and text boxes. The text sits in the WordDocument
 * stream in pieces, and the piece table in the table stream says where each piece is and whether it is one or two
 * bytes a character ([MS-DOC] 2.8.35).
 */
export function docText(cfb: CFB.CFB$Container): string {
  const doc = stream(cfb, "WordDocument");
  if (!doc || doc.byteLength < 0x1aa) throw new UnreadableFile(msg("file.damaged"));
  const flags = doc.getUint16(0x0a, true);
  if (flags & 0x0100) throw passwordProtected();
  if (doc.getUint16(0, true) !== 0xa5ec || doc.getUint16(2, true) < 0xc1) return wordMarks(word95Text(doc, flags));
  const table = stream(cfb, flags & 0x0200 ? "1Table" : "0Table");
  if (!table) throw new UnreadableFile(msg("file.damaged"));

  // character counts of the document's parts, in the order the parts follow each other
  const [body, footnotes, headers, macros, comments, endnotes, textboxes] = [0x4c, 0x50, 0x54, 0x58, 0x5c, 0x60, 0x64].map((at) => doc.getInt32(at, true));
  const afterComments = body + footnotes + headers + macros + comments;
  const wanted = [[0, body + footnotes], [afterComments, afterComments + endnotes + textboxes]];

  let at = doc.getUint32(0x1a2, true);
  const end = at + doc.getUint32(0x1a6, true);
  while (at < end && table.getUint8(at) === 1) at += 3 + table.getUint16(at + 1, true);
  if (at >= end || table.getUint8(at) !== 2) throw new UnreadableFile(msg("file.damaged"));
  const size = table.getUint32(at + 1, true);
  const pieces = (size - 4) / 12;
  const cps = at + 5, pcds = cps + (pieces + 1) * 4;

  const cp1252 = new TextDecoder("windows-1252");
  let out = "";
  for (let i = 0; i < pieces; i++) {
    const first = table.getUint32(cps + i * 4, true), last = table.getUint32(cps + (i + 1) * 4, true);
    const fc = table.getUint32(pcds + i * 8 + 2, true);
    const compressed = (fc & 0x40000000) !== 0;
    const offset = compressed ? (fc & 0x3fffffff) / 2 : fc & 0x3fffffff;
    for (const [from, to] of wanted) {
      const a = Math.max(first, from), b = Math.min(last, to);
      if (a >= b) continue;
      out += compressed ? cp1252.decode(bytesOf(doc, offset + (a - first), offset + (b - first))) : utf16(doc, offset + (a - first) * 2, offset + (b - first) * 2);
    }
  }
  return wordMarks(out);
}

/** Word 6 and 95 keep the text as one run of bytes in the code page of the machine that wrote it, unless the file was fast-saved. */
function word95Text(doc: DataView, flags: number): string {
  const old = new UnreadableFile(msg("file.word95"));
  if (doc.getUint16(0, true) !== 0xa5dc || flags & 0x0004) throw old;
  const bytes = bytesOf(doc, doc.getUint32(0x18, true), doc.getUint32(0x1c, true));
  // the file does not say which code page: GBK is the likely one here, and guessing another would store mojibake
  try { return new TextDecoder("gb18030", { fatal: true }).decode(bytes); } catch { throw old; }
}

/** Word keeps structure as control characters in the text: field brackets, cell ends, breaks, object anchors. */
function wordMarks(raw: string): string {
  let out = "";
  // one entry per open field: true while inside its instruction, which is code and not text
  const fields: boolean[] = [];
  for (const ch of raw) {
    const c = ch.charCodeAt(0);
    if (c === 0x13) fields.push(true);
    else if (c === 0x14) { if (fields.length) fields[fields.length - 1] = false; }
    else if (c === 0x15) fields.pop();
    else if (fields.includes(true)) continue;
    else if (c === 0x0d || c === 0x07 || c === 0x0b) out += "\n";
    else if (c === 0x0c) out += "\n\n";
    else if (c === 0x1e) out += "-";
    else if (c === 0x09 || c >= 0x20) out += ch;
  }
  return out;
}

const TEXT_CHARS = 0x0fa0, TEXT_BYTES = 0x0fa8, SLIDE_LIST = 0x0ff0, SLIDE_PERSIST = 0x03f3, DOCUMENT = 0x03e8;
type Rec = { container: boolean; instance: number; type: number; start: number; end: number };

function* records(v: DataView, from: number, to: number): Generator<Rec> {
  for (let at = from; at + 8 <= to;) {
    const head = v.getUint16(at, true);
    const start = at + 8, end = Math.min(start + v.getUint32(at + 4, true), to);
    yield { container: (head & 0xf) === 0xf, instance: head >> 4, type: v.getUint16(at + 2, true), start, end };
    at = end;
  }
}
const recordAt = (v: DataView, at: number): Rec | undefined => records(v, at, v.byteLength).next().value;

function pptString(v: DataView, r: Rec): string | null {
  const text = r.type === TEXT_CHARS ? utf16(v, r.start, r.end) : r.type === TEXT_BYTES ? byteChars(bytesOf(v, r.start, r.end)) : null;
  return text === null ? null : text.replace(/[\r\u000b]/g, "\n").trim();
}

function deepTexts(v: DataView, from: number, to: number, out: string[] = []): string[] {
  for (const r of records(v, from, to)) {
    const text = pptString(v, r);
    if (text) out.push(text);
    else if (r.container) deepTexts(v, r.start, r.end, out);
  }
  return out;
}

/**
 * One entry per slide of a PowerPoint 97-2003 file, in slide order. Title and body text sit in the document's slide
 * list, text boxes in each slide's own record, and the persist directory says where the live copy of each record is,
 * since a file saved several times keeps the old copies ([MS-PPT] 2.1.2). A file without a usable directory gives
 * all its text as one entry.
 */
export function pptSlides(cfb: CFB.CFB$Container): string[] {
  const doc = stream(cfb, "PowerPoint Document");
  if (!doc) throw new UnreadableFile(msg("file.damaged"));
  const user = stream(cfb, "Current User");
  if (user && user.byteLength >= 20 && user.getUint32(12, true) === 0xf3d1c4df) throw passwordProtected();
  try {
    const slides = user ? slidesInOrder(doc, user.getUint32(16, true)) : null;
    if (slides?.some((s) => s)) return slides;
  } catch { /* offsets that point nowhere: fall through to reading the stream front to back */ }
  return [deepTexts(doc, 0, doc.byteLength).join("\n")];
}

function slidesInOrder(doc: DataView, lastEdit: number): string[] | null {
  const offsets = new Map<number, number>();
  let docRef = 0;
  for (let edit = lastEdit, guard = 0; edit && guard < 1000; guard++) {
    const atom = recordAt(doc, edit);
    if (!atom || atom.type !== 0x0ff5) return null;
    docRef ||= doc.getUint32(atom.start + 16, true);
    const dir = recordAt(doc, doc.getUint32(atom.start + 12, true));
    if (!dir || dir.type !== 0x1772) return null;
    for (let at = dir.start; at + 4 <= dir.end;) {
      const head = doc.getUint32(at, true);
      const first = head & 0xfffff, count = head >>> 20;
      at += 4;
      // edits are walked newest first, so the first offset seen for an id is the live one
      for (let i = 0; i < count; i++, at += 4) if (!offsets.has(first + i)) offsets.set(first + i, doc.getUint32(at, true));
    }
    edit = doc.getUint32(atom.start + 8, true);
  }
  const container = recordAt(doc, offsets.get(docRef) ?? -1);
  if (!container || container.type !== DOCUMENT) return null;
  // per slide: the titles and bullets the list holds, then the slide's own free text boxes
  const slides: { listed: string[]; own: string[] }[] = [];
  for (const list of records(doc, container.start, container.end)) {
    if (list.type !== SLIDE_LIST || list.instance !== 0) continue;
    for (const r of records(doc, list.start, list.end)) {
      if (r.type === SLIDE_PERSIST) {
        const slide = recordAt(doc, offsets.get(doc.getUint32(r.start, true)) ?? -1);
        slides.push({ listed: [], own: slide ? deepTexts(doc, slide.start, slide.end) : [] });
        continue;
      }
      const text = pptString(doc, r);
      if (text) slides.at(-1)?.listed.push(text);
    }
  }
  return slides.map((s) => [...s.listed, ...s.own].join("\n"));
}

const RTF_SKIP = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "headerl", "headerr", "headerf", "footerl", "footerr", "footerf", "object", "themedata", "colorschememapping", "datastore", "latentstyles", "generator", "listtable", "listoverridetable", "revtbl", "rsidtbl", "xmlnstbl", "fldinst", "bkmkstart", "bkmkend", "nonshppict"]);
const RTF_CHARS: Record<string, string> = { par: "\n", line: "\n", sect: "\n\n", page: "\n\n", row: "\n", cell: "\n", tab: "\t", emdash: "—", endash: "–", lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", bullet: "•", emspace: " ", enspace: " ", "~": " ", "_": "-", "\n": "\n", "\r": "\n", "{": "{", "}": "}", "\\": "\\" };
const RTF_CODEPAGES: Record<number, string> = { 936: "gb18030", 950: "big5", 932: "shift_jis", 949: "euc-kr", 65001: "utf-8" };
/** \fcharsetN of a font → the code page its \'hh bytes are in. Charsets not listed use the document's code page. */
const RTF_CHARSETS: Record<number, string> = { 128: "shift_jis", 129: "euc-kr", 134: "gb18030", 136: "big5", 161: "windows-1253", 162: "windows-1254", 163: "windows-1258", 177: "windows-1255", 178: "windows-1256", 186: "windows-1257", 204: "windows-1251", 222: "windows-874", 238: "windows-1250" };
const RTF_FONT = /\\f(\d+)(?:\\(?!fcharset)[a-z]+-?\d* ?)*\\fcharset(\d+)/g;
const RTF_TOKEN = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n\x80-\xff]+)|([\x80-\xff])/gi;

/**
 * The text of an RTF document. Characters outside ASCII come as \uN followed by a fallback to skip, or as \'hh bytes
 * in the code page of the font in use, or failing that the one the header names, which is 936 (GBK) on Chinese Windows.
 */
export function rtfText(data: Uint8Array): string {
  const src = byteChars(data);
  const page = Number(src.slice(0, 4000).match(/\\ansicpg(\d+)/)?.[1] ?? 1252);
  const ofDocument = RTF_CODEPAGES[page] ?? (page >= 1250 && page <= 1258 ? `windows-${page}` : "windows-1252");
  const ofFont = new Map([...src.matchAll(RTF_FONT)].flatMap(([, font, charset]) => (RTF_CHARSETS[Number(charset)] ? [[Number(font), RTF_CHARSETS[Number(charset)]] as const] : [])));
  const plain = ofFont.get(Number(src.slice(0, 4000).match(/\\deff(\d+)/)?.[1] ?? -1)) ?? ofDocument;
  let out = "";
  let pending: number[] = [];
  const flush = (encoding: string) => { if (pending.length) { out += new TextDecoder(encoding).decode(Uint8Array.from(pending)); pending = []; } };
  // per open group: is it a destination whose content is not document text, how many fallback characters follow a \u,
  // and the code page of the font in use
  const groups: { skip: boolean; uc: number; encoding: string }[] = [{ skip: false, uc: 1, encoding: plain }];
  let fallback = 0;
  let star = false;
  for (const m of src.matchAll(RTF_TOKEN)) {
    const g = groups[groups.length - 1];
    const [, word, arg, hex, symbol, brace, text, raw] = m;
    // some writers put GBK bytes in as they are, without the \'hh escape
    if (hex !== undefined || raw !== undefined) {
      if (fallback > 0) fallback--; else if (!g.skip) pending.push(hex !== undefined ? parseInt(hex, 16) : raw.charCodeAt(0));
      continue;
    }
    flush(g.encoding);
    if (brace === "{") groups.push({ ...g });
    else if (brace === "}") { if (groups.length > 1) groups.pop(); fallback = 0; }
    else if (symbol === "*") { star = true; continue; }
    else if (word !== undefined) {
      const w = word.toLowerCase();
      if (star || RTF_SKIP.has(w)) g.skip = true;
      else if (w === "uc") g.uc = Number(arg ?? 1);
      else if (w === "f" && arg !== undefined) g.encoding = ofFont.get(Number(arg)) ?? ofDocument;
      else if (w === "plain") g.encoding = plain;
      else if (w === "u" && arg !== undefined) { if (!g.skip) out += String.fromCharCode(Number(arg) & 0xffff); fallback = g.uc; }
      else if (!g.skip && RTF_CHARS[w] !== undefined) out += RTF_CHARS[w];
    }
    else if (symbol !== undefined) { if (!g.skip && RTF_CHARS[symbol] !== undefined) out += RTF_CHARS[symbol]; }
    else if (text !== undefined) {
      const skipped = Math.min(fallback, text.length);
      fallback -= skipped;
      if (!g.skip) out += text.slice(skipped);
    }
    star = false;
  }
  flush(groups[groups.length - 1].encoding);
  return out;
}
