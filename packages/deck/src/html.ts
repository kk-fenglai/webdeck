// Reading HTML the way a browser does, one pass, without building a tree.

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";

/**
 * Where the open tag whose name ends at `i` ends, or -1 when it never closes. A quote opens a value only after `=`, and
 * a `>` inside a quoted value does not end the tag.
 */
export function tagEnd(html: string, i: number): number {
  let quote = "";
  let afterEq = false;
  for (; i < html.length; i++) {
    const c = html[i];
    if (quote) { if (c === quote) quote = ""; }
    else if (c === ">") return i + 1;
    else if (afterEq && (c === '"' || c === "'")) quote = c;
    if (!isSpace(c)) afterEq = c === "=" && !quote;
  }
  return -1;
}

/** Elements whose content is text, where `<!--` starts no comment. */
const TEXT_ONLY = /^(?:script|style|textarea|xmp)$/i;

/** The HTML without its comments. One that never closes runs to the end, as it does in a browser. */
export function stripComments(html: string): string {
  let out = "";
  let at = 0;
  const open = /<!--|<([a-z][^\s/>]*)/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const after = m.index + m[0].length;
    let next: number;
    if (m[1]) {
      next = tagEnd(html, after);
      if (next > 0 && TEXT_ONLY.test(m[1])) {
        const close = new RegExp(`</${m[1]}(?=[\\s/>])`, "gi");
        close.lastIndex = next;
        next = close.exec(html)?.index ?? -1;
      }
      if (next < 0) break;
    } else {
      out += html.slice(at, m.index);
      const close = /^-?>/.test(html.slice(after, after + 2)) ? /-?>/g : /--!?>/g;
      close.lastIndex = after;
      next = close.exec(html) ? close.lastIndex : html.length;
      at = next;
    }
    open.lastIndex = next;
  }
  return out + html.slice(at);
}
