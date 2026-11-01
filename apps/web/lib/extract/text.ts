// Turns an uploaded file into per-page plain text. Pure functions, no DB.
import type { FileKind, PageText } from "@/lib/db/schema";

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

export async function extractPages(kind: FileKind, data: Uint8Array, name: string): Promise<PageText[]> {
  switch (kind) {
    case "pdf": return pdfPages(data);
    case "xlsx": return sheetPages(data);
    case "csv": return sheetPages(data, true);
    case "pptx": return pptxPages(data);
    case "docx": return docxPages(data);
    case "image": return [];
    default: return textPages(new TextDecoder().decode(data), name);
  }
}

async function pdfPages(data: Uint8Array): Promise<PageText[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { text } = await extractText(pdf, { mergePages: false });
  return (text as string[]).map((t, i) => ({ page: i + 1, text: normalize(t) })).filter((p) => p.text.length > 0);
}

async function sheetPages(data: Uint8Array, csv = false): Promise<PageText[]> {
  const XLSX = await import("xlsx");
  const wb = csv ? XLSX.read(new TextDecoder().decode(data), { type: "string" }) : XLSX.read(data, { type: "array" });
  return wb.SheetNames.map((sn, i) => {
    const ws = wb.Sheets[sn];
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, blankrows: false, defval: "" }) as unknown[][];
    const text = rows.map((r) => r.map((c) => String(c ?? "").trim()).join(" | ")).join("\n");
    return { page: i + 1, label: sn, text: normalize(text) };
  }).filter((p) => p.text.length > 0);
}

async function pptxPages(data: Uint8Array): Promise<PageText[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
  const names = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
  const out: PageText[] = [];
  for (const n of names) {
    const xml = await zip.file(n)!.async("string");
    const text = xmlText(xml, /<a:t[^>]*>([\s\S]*?)<\/a:t>/g, /<\/a:p>/g);
    if (text) out.push({ page: num(n), text });
  }
  return out;
  function num(s: string) { return parseInt(s.match(/slide(\d+)/)?.[1] ?? "0", 10); }
}

async function docxPages(data: Uint8Array): Promise<PageText[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) return [];
  const text = xmlText(xml, /<w:t[^>]*>([\s\S]*?)<\/w:t>/g, /<\/w:p>/g);
  return textPages(text, "docx");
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
