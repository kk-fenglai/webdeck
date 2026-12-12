import { decodeEntities } from "@webdeck/deck";

export type Aspect = "1:1" | "4:3" | "3:4" | "16:9" | "9:16";
export type Slot = { index: number; tag: string } & ({ kind: "gen"; prompt: string; aspect: Aspect } | { kind: "file"; fileId: string });

const ASPECTS: readonly string[] = ["1:1", "4:3", "3:4", "16:9", "9:16"];
const IMG = /<img\b[^>]*>/gi;
// A tag cannot extend past the last ">", so matching only the prefix keeps unterminated tags from rescanning the tail.
const imgTags = (html: string) => html.slice(0, html.lastIndexOf(">") + 1).matchAll(IMG);
function replaceImgs(html: string, fn: (tag: string) => string): string {
  const cut = html.lastIndexOf(">") + 1;
  return html.slice(0, cut).replace(IMG, fn) + html.slice(cut);
}
const attrRe = (name: string) => new RegExp(`\\s${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+)))?(?=[\\s/>])`, "i");

function attr(tag: string, name: string): string | null {
  const m = attrRe(name).exec(tag);
  if (!m) return null;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? "");
}

export const strip = (tag: string, name: string) => tag.replace(new RegExp(attrRe(name).source, "gi"), "");

/** An open tag without its closing `>`, self-closing `/` and trailing whitespace. */
export function tagBody(tag: string): string {
  const body = tag.endsWith(">") ? tag.slice(0, -1) : tag;
  return (body.endsWith("/") ? body.slice(0, -1) : body).trimEnd();
}

function slotOf(tag: string, index: number): Slot | null {
  const gen = attr(tag, "data-wd-gen");
  if (gen !== null) {
    const a = attr(tag, "data-wd-aspect") ?? "";
    return { index, tag, kind: "gen", prompt: gen, aspect: (ASPECTS.includes(a) ? a : "16:9") as Aspect };
  }
  const file = attr(tag, "data-wd-file");
  return file ? { index, tag, kind: "file", fileId: file } : null;
}

export function findSlots(html: string): Slot[] {
  const out: Slot[] = [];
  for (const m of imgTags(html)) {
    const s = slotOf(m[0], out.length);
    if (s) out.push(s);
  }
  return out;
}

export function fillSlots(html: string, filled: Map<number, { imageId: string; ai: boolean }>): string {
  let n = 0;
  return replaceImgs(html, (tag) => {
    const s = slotOf(tag, n);
    if (!s) return tag;
    n++;
    const f = filled.get(s.index);
    if (!f) return tag;
    const rest = tagBody(["data-wd-gen", "data-wd-aspect", "data-wd-file", "src"].reduce(strip, tag)).replace(/^<img\b/i, "");
    return `<img data-wd-img="${f.imageId.replace(/"/g, "&quot;")}"${f.ai ? " data-wd-ai" : ""}${rest}>`;
  });
}

function imageIds(html: string, aiOnly: boolean): string[] {
  const ids = new Set<string>();
  for (const m of imgTags(html)) {
    const id = attr(m[0], "data-wd-img");
    if (id && (!aiOnly || attrRe("data-wd-ai").test(m[0]))) ids.add(id);
  }
  return [...ids];
}

export const aiImageIds = (html: string) => imageIds(html, true);
export const allImageIds = (html: string) => imageIds(html, false);

export type StoredImage = { id: string; ai: boolean; tag: string };

/** Rewrites every stored image tag (`data-wd-img`); other <img> tags are left alone. */
export function mapStoredImages(html: string, fn: (img: StoredImage) => string): string {
  return replaceImgs(html, (tag) => {
    const id = attr(tag, "data-wd-img");
    return id ? fn({ id, ai: attrRe("data-wd-ai").test(tag), tag }) : tag;
  });
}
