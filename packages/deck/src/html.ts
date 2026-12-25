// Reading HTML the way a browser does, one pass, without building a tree.

export const esc = (s: unknown) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

/** Every element of HTML, those browsers still show although they are obsolete, and those of SVG and MathML. */
const ELEMENTS = new Set((
  "a abbr acronym address applet area article aside audio b base basefont bdi bdo bgsound big blink blockquote body br button canvas caption center cite code col colgroup " +
  "data datalist dd del details dfn dialog dir div dl dt em embed fencedframe fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html " +
  "i iframe image img input ins kbd keygen label legend li link listing main map mark marquee menu menuitem meta meter nav nobr noembed noframes noscript object ol optgroup option output " +
  "p param picture plaintext pre progress q rb rp rt rtc ruby s samp script search section select selectedcontent slot small source span strike strong style sub summary sup " +
  "table tbody td template textarea tfoot th thead time title tr track tt u ul var video wbr xmp " +
  "svg animate animatemotion animatetransform circle clippath defs desc ellipse feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap " +
  "fedistantlight fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology feoffset fepointlight fespecularlighting fespotlight fetile " +
  "feturbulence filter foreignobject g line lineargradient marker mask metadata mpath path pattern polygon polyline radialgradient rect set stop switch symbol text textpath tspan use view " +
  "math annotation annotation-xml maction menclose merror mfenced mfrac mi mmultiscripts mn mo mover mpadded mphantom mprescripts mroot mrow ms mspace msqrt mstyle msub msubsup msup mtable mtd " +
  "mtext mtr munder munderover semantics"
).split(" "));

/** Whether a tag of this name is HTML; browsers drop any other tag and with it what was written in it. */
export const isElement = (name: string) => ELEMENTS.has(name.toLowerCase());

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
