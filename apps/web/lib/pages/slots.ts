import { decodeEntities } from "@webdeck/deck";

export type Aspect = "1:1" | "4:3" | "3:4" | "16:9" | "9:16";
export type Slot = { index: number; tag: string } & ({ kind: "gen"; prompt: string; aspect: Aspect } | { kind: "file"; fileId: string });

const ASPECTS: readonly string[] = ["1:1", "4:3", "3:4", "16:9", "9:16"];
const IMG_OPEN = /<img\b/gi;
const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";

/**
 * Each `<img>` open tag as [start, end). As in a browser, a quote opens a value only after `=`, and a `>` inside a
 * quoted value does not end the tag. A tag that never closes ends the scan: the rest is text. One pass, so linear.
 */
function imgTagSpans(html: string): [number, number][] {
  const out: [number, number][] = [];
  IMG_OPEN.lastIndex = 0;
  for (let m = IMG_OPEN.exec(html); m; m = IMG_OPEN.exec(html)) {
    let i = m.index + m[0].length;
    let quote = "";
    let afterEq = false;
    for (; i < html.length; i++) {
      const c = html[i];
      if (quote) { if (c === quote) quote = ""; }
      else if (c === ">") break;
      else if (afterEq && (c === '"' || c === "'")) quote = c;
      if (!isSpace(c)) afterEq = c === "=" && !quote;
    }
    if (i >= html.length) break;
    out.push([m.index, i + 1]);
    IMG_OPEN.lastIndex = i + 1;
  }
  return out;
}

function replaceImgs(html: string, fn: (tag: string) => string): string {
  let out = "";
  let at = 0;
  for (const [start, end] of imgTagSpans(html)) {
    out += html.slice(at, start) + fn(html.slice(start, end));
    at = end;
  }
  return out + html.slice(at);
}

const imgTags = (html: string) => imgTagSpans(html).map(([start, end]) => html.slice(start, end));

type Attr = { name: string; value: string; start: number; end: number };
// Name, then an optional value; the scan resumes after each value, so text inside a value is never read as a name.
const ATTR = /([^\s/>=][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;

/** The attributes of one `<img …>` tag, names lowercased, values decoded, with their spans in the tag. */
function attrs(tag: string): Attr[] {
  const out: Attr[] = [];
  ATTR.lastIndex = 4;
  for (let m = ATTR.exec(tag); m; m = ATTR.exec(tag)) {
    out.push({ name: m[1].toLowerCase(), value: decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const attr = (tag: string, name: string): string | null => attrs(tag).find((a) => a.name === name)?.value ?? null;

/** The tag without any `name` attribute, and without the whitespace before each. */
export function strip(tag: string, name: string): string {
  let out = "";
  let at = 0;
  for (const a of attrs(tag)) {
    if (a.name !== name) continue;
    let start = a.start;
    while (start > at && isSpace(tag[start - 1])) start--;
    out += tag.slice(at, start);
    at = a.end;
  }
  return out + tag.slice(at);
}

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
  for (const tag of imgTags(html)) {
    const s = slotOf(tag, out.length);
    if (s) out.push(s);
  }
  return out;
}

/** Puts a stored image (`data-wd-img`, by slot index) in place of each filled slot. */
export function fillSlots(html: string, filled: Map<number, string>): string {
  let n = 0;
  return replaceImgs(html, (tag) => {
    const s = slotOf(tag, n);
    if (!s) return tag;
    n++;
    const imageId = filled.get(s.index);
    if (imageId === undefined) return tag;
    const rest = tagBody(["data-wd-gen", "data-wd-aspect", "data-wd-file", "src"].reduce(strip, tag)).replace(/^<img\b/i, "");
    return `<img data-wd-img="${imageId.replace(/"/g, "&quot;")}"${rest}>`;
  });
}

export function allImageIds(html: string): string[] {
  const ids = new Set<string>();
  for (const tag of imgTags(html)) {
    const id = attr(tag, "data-wd-img");
    if (id) ids.add(id);
  }
  return [...ids];
}

export type StoredImage = { id: string; tag: string };

/** Rewrites every stored image tag (`data-wd-img`); other <img> tags are left alone. */
export function mapStoredImages(html: string, fn: (img: StoredImage) => string): string {
  return replaceImgs(html, (tag) => {
    const id = attr(tag, "data-wd-img");
    return id ? fn({ id, tag }) : tag;
  });
}
