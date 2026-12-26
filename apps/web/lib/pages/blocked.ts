// What a page brings along that its frame does not let it use (pageCsp and SANDBOX in ./frame), so its author hears of it
// before anyone else sees the gaps. Read from the markup and the CSS; what a script only asks for while it runs is not
// seen, except for the usual ways to ask.
import { decodeEntities, stripComments } from "@webdeck/deck";
import { attr, openTagSpans } from "./slots";

export type BlockedKind = "script" | "style" | "font" | "image" | "media" | "frame" | "form" | "request" | "storage";
/** `from` names up to three of the sites or files. */
export type Blocked = { kind: BlockedKind; from: string[] };

const HERE = "https://page.invalid";
const SHOWN = 3;

/** What stands inside each `name` element. It runs to the closing tag, whatever tags its text has. */
function contents(html: string, name: "style" | "script"): string[] {
  const close = new RegExp(`</${name}`, "gi");
  const out: string[] = [];
  let at = 0;
  for (const [open, start] of openTagSpans(html, name)) {
    if (open < at) continue;
    close.lastIndex = start;
    at = close.exec(html)?.index ?? html.length;
    out.push(html.slice(start, at));
  }
  return out;
}

const parsed = (url: string) => { try { return new URL(url.trim(), `${HERE}/`); } catch { return null; } };
const from = (host: string) => (url: URL) => url.origin === `https://${host}`;
const inline = (url: URL) => url.protocol === "data:" || url.protocol === "blob:";
const never = () => false;
/** The addresses each kind may still be loaded from. */
const ALLOWED: Record<"script" | "style" | "font" | "image" | "media" | "frame", (url: URL) => boolean> = {
  script: never, style: from("fonts.googleapis.com"), font: from("fonts.gstatic.com"), image: inline, media: never, frame: (url) => url.protocol === "about:",
};

export function blockedIn(source: string): Blocked[] {
  const html = stripComments(source);
  const found = new Map<BlockedKind, Set<string>>();
  const block = (kind: BlockedKind, name = "") => {
    const names = found.get(kind) ?? found.set(kind, new Set()).get(kind)!;
    if (name) names.add(name.slice(0, 40));
  };
  const load = (kind: keyof typeof ALLOWED, address: string | null | undefined) => {
    const url = address?.trim() && !address.trim().startsWith("#") ? parsed(address) : null;
    if (!url || ALLOWED[kind](url)) return;
    block(kind, inline(url) ? "" : url.origin === HERE ? url.pathname.split("/").at(-1) : url.host);
  };
  const tags = (name: string) => openTagSpans(html, name).map(([start, end]) => html.slice(start, end));
  // an address can hold a comma itself, but only a data: one does, and those are allowed
  const set = (tag: string) => { const all = attr(tag, "srcset"); if (all && !/^\s*data:/i.test(all)) for (const one of all.split(",")) load("image", one.trim().split(/\s/)[0]); };

  for (const tag of tags("script")) load("script", attr(tag, "src"));
  for (const tag of tags("link")) if (/(^|\s)stylesheet(\s|$)/i.test(attr(tag, "rel") ?? "")) load("style", attr(tag, "href"));
  for (const tag of tags("img")) { load("image", attr(tag, "src")); set(tag); }
  for (const tag of tags("image")) load("image", attr(tag, "href") ?? attr(tag, "xlink:href"));
  for (const tag of tags("source")) { load("media", attr(tag, "src")); set(tag); }
  for (const name of ["video", "audio"]) for (const tag of tags(name)) { load("media", attr(tag, "src")); load("image", attr(tag, "poster")); }
  for (const [name, at] of [["iframe", "src"], ["embed", "src"], ["object", "data"]]) for (const tag of tags(name)) load("frame", attr(tag, at));
  if (tags("form").length) block("form");

  const inStyles = [...html.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => decodeEntities(m[1] ?? m[2]));
  for (const css of [...contents(html, "style"), ...inStyles]) {
    for (const [, address] of css.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gi)) load("style", address);
    const rest = css.replace(/@import[^;]*/gi, "");
    for (const part of rest.split(/(?=@font-face)/i)) {
      const face = /^@font-face/i.test(part) ? part.indexOf("}") + 1 || part.length : 0;
      for (const url of part.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))/gi)) load(url.index < face ? "font" : "image", url[1] ?? url[2] ?? url[3]);
    }
  }
  for (const code of contents(html, "script")) {
    if (/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/.test(code)) block("request");
    if (/\b(?:localStorage|sessionStorage|indexedDB)\b|\bdocument\.cookie\b/.test(code)) block("storage");
    for (const [, address] of code.matchAll(/\b(?:from|import)\s*\(?\s*["'](https?:[^"']+)["']/g)) load("script", address);
  }
  return [...found].map(([kind, names]) => ({ kind, from: [...names].slice(0, SHOWN) }));
}
