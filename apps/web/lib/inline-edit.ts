// Editing a deck's text in place: turning an edited block of the preview back into Markdown and writing it into the source.
// Pure; the DOM wiring is in components/deck-editing.ts.

/** Replace `[start, end)` of the deck source with `text`. */
export type Splice = { start: number; end: number; text: string };

export const applySplice = (md: string, s: Splice) => md.slice(0, s.start) + s.text + md.slice(s.end);

/** What `inlineMarkdown` reads of a DOM node; a real Node fits it. */
export type InlineNode = {
  nodeType: number;
  textContent: string | null;
  childNodes: ArrayLike<InlineNode>;
  tagName?: string;
  getAttribute?: (name: string) => string | null;
};

const WRAP: Record<string, string> = { STRONG: "**", B: "**", EM: "*", I: "*", DEL: "~~", S: "~~" };
const KNOWN = new Set([...Object.keys(WRAP), "A", "CODE", "BR"]);
const raw = (node: InlineNode) => node.getAttribute?.("data-wd-raw") ?? null;

/** Whether a block holds only inline content that `inlineMarkdown` can write back without loss. */
export function isPlainInline(node: InlineNode): boolean {
  return Array.from(node.childNodes).every((child) => child.nodeType !== 1 || raw(child) !== null || (KNOWN.has(child.tagName ?? "") && isPlainInline(child)));
}

/** A web address as the renderer finds one in plain text, up to the next space. A backslash in it would become part of the address. */
const ADDRESS = /((?:(?:ftp|https?):\/\/|www\.)[a-z\d-][^\s<]*)/i;
/** In angle brackets an address ends where the brackets do, and every character in it stands for itself. */
const bracketed = (address: string) => `<${address}>`;
const keepEntities = (address: string) => address.replace(/&(?=#?\w+;)/g, "&amp;");

/**
 * Written text that looks like one of the slides' own marks stays text. The marks are looked for outside of Markdown, also
 * from one line to the next. The studio does so in the finished page, where a backslash is gone, so there one of the two
 * brackets is written as its number.
 */
export const unmarked = (text: string) => text
  .replace(/\\?<!--/g, "<\\!--")
  .replace(/\\?\[(?=\\?\[(?:待补充|TODO|To confirm))/g, "&#91;")
  .replace(/\{(?=\{(?:src|v|chart)[:：])/g, "&#123;");

function escapeText(text: string, cell: boolean, inLink: boolean): string {
  const plain = (s: string) => s
    .replace(/[\\`*~[\]<]/g, "\\$&")
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    .replace(/&(?=#?\w+;)/g, "\\&");
  const clean = text.replace(/\u200b/g, "").replace(/[\n\u00a0]/g, " ");
  // the text of a link is not searched for addresses
  const out = unmarked(inLink ? plain(clean) : clean.split(ADDRESS).map((part, i, parts) => {
    if (i % 2 === 0) return plain(part);
    return parts[i + 1].startsWith("<") && !/^www/i.test(part) ? bracketed(keepEntities(part)) : keepEntities(part);
  }).join(""));
  return cell ? out.replace(/\|/g, "\\|") : out;
}

/** The children of a node; text that the browser keeps in several pieces is read as one. */
function pieces(node: InlineNode): InlineNode[] {
  const all: InlineNode[] = [];
  for (const child of Array.from(node.childNodes)) {
    const last = all.at(-1);
    if (child.nodeType === 3 && last?.nodeType === 3) all[all.length - 1] = { nodeType: 3, textContent: `${last.textContent ?? ""}${child.textContent ?? ""}`, childNodes: [] };
    else all.push(child);
  }
  return all;
}

function inline(node: InlineNode, cell: boolean, inLink = false): string {
  if (node.nodeType === 3) return escapeText(node.textContent ?? "", cell, inLink);
  if (node.nodeType !== 1) return "";
  const source = raw(node);
  if (source !== null) return source;
  const tag = node.tagName ?? "";
  if (tag === "BR") return cell ? "<br>" : " ";
  if (tag === "CODE") return node.textContent ? `\`${node.textContent}\`` : "";
  const href = tag === "A" ? node.getAttribute?.("href") ?? "" : "";
  if (/^(?:ftp|https?):\/\/[^\s<>|]+$/i.test(href) && node.textContent === href && Array.from(node.childNodes).every((c) => c.nodeType === 3)) return bracketed(keepEntities(href));
  const inner = pieces(node).map((child) => inline(child, cell, inLink || tag === "A")).join("");
  // markers must hug the text: "**bold **" is not bold
  const [, lead, body, trail] = inner.match(/^(\s*)([\s\S]*?)(\s*)$/) as RegExpMatchArray;
  if (!body) return inner;
  if (tag === "A") return `${lead}[${body}](${href})${trail}`;
  const mark = WRAP[tag];
  return mark ? `${lead}${mark}${body}${mark}${trail}` : inner;
}

/** The inline Markdown of an edited block. `cell` is for a table cell, where a pipe would end the cell. */
export function inlineMarkdown(block: InlineNode, cell = false): string {
  const text = pieces(block).map((child) => inline(child, cell)).join("").trim()
    // alone on a line these would start a new slide or the speaker notes
    .replace(/^(?=-{3,}$|\?{3}$)/, "\\");
  // at the start of a line these would open a heading, a quote or a list, or draw a rule
  return cell ? text : text.replace(/^(?:>|[#+-](?=\s|#|$|[-\s]*$))/, "\\$&").replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
}

function line(md: string, start: number, end: number): [number, number] {
  const to = md.indexOf("\n", end);
  return [md.lastIndexOf("\n", start - 1) + 1, to < 0 ? md.length : to];
}

/**
 * Adds a block holding `text` right after the block at `[start, end)`: the next list item after an item, a new
 * paragraph after a paragraph or a heading. `at` is where the new block's text starts once the splice is applied.
 */
export function insertAfter(md: string, start: number, end: number, text: string): { splice: Splice; at: number } {
  const [from, to] = line(md, start, end);
  const lead = md.slice(from, start);
  const item = /(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?$/.test(lead);
  const prefix = item
    ? lead.replace(/(\d+)([.)]\s+)$/, (_, n: string, rest: string) => `${Number(n) + 1}${rest}`).replace(/\[[xX]\](\s+)$/, "[ ]$1")
    : lead.replace(/#+\s+$/, "");
  const before = item ? `\n${prefix}` : `\n${prefix.trimEnd()}\n${prefix}`;
  return { splice: { start: to, end: to, text: before + text }, at: to + before.length };
}

/** Removes the block at `[start, end)` together with its line, so no empty bullet or heading is left behind. */
export function removeBlock(md: string, start: number, end: number): Splice {
  const [from, to] = line(md, start, end);
  let stop = Math.min(to + 1, md.length);
  // a paragraph leaves its blank line behind; one between the neighbours is enough
  if (md.slice(Math.max(0, from - 2), from) === "\n\n" && md[stop] === "\n") stop++;
  return { start: from, end: stop, text: "" };
}

/** Where a range of the source ends up after `s`; null when the splice removed it. */
export function shiftRange(range: [number, number], s: Splice): [number, number] | null {
  if (range[1] <= s.start) return range;
  const delta = s.text.length - (s.end - s.start);
  if (range[0] >= s.end) return [range[0] + delta, range[1] + delta];
  return null;
}

/** What makes `to` out of `from`, as one splice. */
export function change(from: string, to: string): Splice {
  let start = 0;
  while (start < from.length && from[start] === to[start]) start++;
  let tail = 0;
  while (tail < Math.min(from.length, to.length) - start && from.at(-1 - tail) === to.at(-1 - tail)) tail++;
  return { start, end: from.length - tail, text: to.slice(start, to.length - tail) };
}
