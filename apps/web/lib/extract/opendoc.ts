// Text from the zip formats that are not Microsoft's: OpenDocument (.odt, .odp) and EPUB. Pure, no DB.
import type JSZip from "jszip";
import type { PageText } from "@/lib/db/schema";
import { decodeEntities, htmlText, imageMarker, normalize, textPages, type Collector } from "./text";
import { passwordProtected, UnreadableFile } from "./sniff";
import { msg } from "@/lib/i18n/errors";

/** An .odt is split like any long text; an .odp gives one page per slide. Pictures are marked where they sit. */
export async function odfPages(zip: JSZip, slides: boolean, { collect }: Collector): Promise<PageText[]> {
  if ((await zip.file("META-INF/manifest.xml")?.async("string"))?.includes("manifest:encryption-data")) throw passwordProtected();
  const xml = await zip.file("content.xml")?.async("string");
  if (!xml) throw new UnreadableFile(msg("file.damaged"));
  const body = xml.slice(Math.max(0, xml.indexOf("<office:body"))).replace(/<(text:tracked-changes|office:annotation|text:note-citation|svg:title|svg:desc)\b[\s\S]*?<\/\1>/g, "");
  const marks: string[] = [];
  for (const [, href] of body.matchAll(IMAGE)) {
    const id = await collect(href, async () => zip.file(decodeEntities(href))?.async("uint8array"));
    marks.push(id === null ? "" : `\n${imageMarker(id)}\n`);
  }
  let i = 0;
  const marked = body.replace(IMAGE, () => marks[i++]);
  if (!slides) return textPages(odfText(marked), "odt");
  return marked.split(/<draw:page\b[^>]*>/).slice(1).map((slide, n) => ({ page: n + 1, text: odfText(slide.replace(/<presentation:notes[\s\S]*?<\/presentation:notes>/g, "")) })).filter((p) => p.text);
}

const IMAGE = /<draw:image\b[^>]*?\bxlink:href="([^"]+)"[^>]*>/g;

function odfText(xml: string): string {
  // a footnote sits in the middle of the sentence it belongs to
  const inline = xml.replace(/<text:note\b[\s\S]*?<\/text:note>/g, (note) => ` [注：${note.replace(/<[^>]+>/g, " ").trim()}] `);
  return normalize(decodeEntities(inline
    .replace(/<text:(tab|s)\b[^>]*\/>/g, " ")
    .replace(/<text:line-break\s*\/>|<\/text:(p|h)>|<\/table:table-cell>/g, "\n")
    .replace(/<[^>]+>/g, ""))).replace(/\n{2,}/g, "\n");
}

/** The chapters of an EPUB in reading order, which its package file lists. */
export async function epubPages(zip: JSZip): Promise<PageText[]> {
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/<rootfile\b[^>]*\bfull-path="([^"]+)"/)?.[1];
  const opf = opfPath ? await zip.file(opfPath)?.async("string") : undefined;
  if (!opfPath || !opf) throw new UnreadableFile(msg("file.damaged"));
  const dir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  const hrefs = new Map<string, string>();
  for (const [tag] of opf.matchAll(/<item\b[^>]*>/g)) {
    const id = attr(tag, "id"), href = attr(tag, "href");
    if (id && href) hrefs.set(id, href);
  }
  // fonts are often listed here too, which is harmless; a listed chapter is rights-managed and unreadable
  const locked = (await zip.file("META-INF/encryption.xml")?.async("string")) ?? "";
  const chapters: string[] = [];
  for (const [tag] of opf.matchAll(/<itemref\b[^>]*>/g)) {
    const href = hrefs.get(attr(tag, "idref") ?? "");
    if (!href) continue;
    if (locked.includes(`"${dir}${href}"`)) throw new UnreadableFile(msg("file.drm"));
    const html = await zip.file(dir + decodeURIComponent(decodeEntities(href)).split("#")[0])?.async("string");
    if (html) chapters.push(htmlText(html));
  }
  return textPages(chapters.join("\n\n"), "epub");
}
