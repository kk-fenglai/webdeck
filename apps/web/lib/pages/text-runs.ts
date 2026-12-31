// The words of a free page that a person may change by hand: where each unbroken run of them stands in the stored HTML,
// and that HTML with one run changed and every other byte as it was. Server only.
import { createHash } from "node:crypto";
import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { collapsed, differing, hasWords, RUN_MARK, SPACE } from "./text-messages";

type Run = { start: number; end: number; text: string };

/** Their text is no words on the page, or cannot be clicked. */
const NOT_WORDS = new Set(["script", "style", "title", "textarea", "option", "noscript", "template", "iframe", "xmp", "noembed", "noframes", "plaintext"]);
/** Space that HTML folds, as written: it may stand there as a character reference. */
const GAP = `(?:${SPACE}|&#0*(?:9|10|12|13|32)(?!\\d);?|&#[xX]0*(?:9|[aAcCdD]|20)(?![\\da-fA-F]);?|&Tab;|&NewLine;)`;
const IS_GAP = new RegExp(`^${GAP}`);
/** Pieces of a run as written: space between words, a character reference (also one that is not finished), any other character. */
const PIECES = new RegExp(`${GAP}+|&#?\\w*;?|[^]`, "g");

/**
 * A run whose place in the source is not certain, as in wrongly nested tags, is left out. So are all runs in elements
 * that share one start tag: of a <b> left open, a browser makes another one in the next paragraph, with the same
 * attributes, and the mark on the tag could mean the words in either. The parser gives them one list of attributes.
 * `marks`: for each open tag, where its name ends and the runs right inside it.
 */
function readRuns(html: string): { runs: Run[]; marks: [at: number, runs: number[]][] } {
  const runs: Run[] = [], marks: [number, number[]][] = [];
  const page = parse(html, { sourceCodeLocationInfo: true });
  const met = new Set<unknown>(), shared = new Set<unknown>();
  const count = (node: DefaultTreeAdapterTypes.ParentNode) => {
    if ("attrs" in node) (met.has(node.attrs) ? shared : met).add(node.attrs);
    for (const child of node.childNodes) if ("childNodes" in child) count(child);
  };
  count(page);
  const walk = (node: DefaultTreeAdapterTypes.ParentNode) => {
    const element = "attrs" in node ? node : null, tag = element?.sourceCodeLocation?.startTag, sure = tag && !shared.has(element!.attrs);
    const inside: number[] = [];
    for (const child of node.childNodes) {
      if (child.nodeName === "#text") {
        const { value, sourceCodeLocation: at } = child as DefaultTreeAdapterTypes.TextNode, text = collapsed(value);
        if (!hasWords(text) || !sure || !at || /<[a-z/!?]/i.test(html.slice(at.startOffset, at.endOffset))) continue;
        inside.push(runs.push({ start: at.startOffset, end: at.endOffset, text }) - 1);
      } else if ("childNodes" in child && !NOT_WORDS.has(child.nodeName)) walk(child);
    }
    // a mark the page brought along itself is made to say nothing
    if (tag && (inside.length || element!.attrs.some((a) => a.name === RUN_MARK))) marks.push([tag.startOffset + /^<[^\s/>]*/.exec(html.slice(tag.startOffset, tag.endOffset))![0].length, inside]);
  };
  walk(page);
  return { runs, marks: marks.sort(([a], [b]) => a - b) };
}

/** The page with each run's number on the tag right around it, for the studio's preview only, and the words of the runs in that order. */
export function markRuns(html: string): { html: string; texts: string[] } {
  const { runs, marks } = readRuns(html);
  const out: string[] = [];
  let from = 0;
  for (const [at, inside] of marks) {
    out.push(html.slice(from, at), ` ${RUN_MARK}="${inside}"`);
    from = at;
  }
  return { html: out.join("") + html.slice(from), texts: runs.map((r) => r.text) };
}

/** Tells one page from another by every character of its HTML, tags and spaces included. */
export const htmlMark = (html: string) => createHash("sha256").update(html).digest("hex");

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");
const decoded = (unit: string) => (IS_GAP.test(unit) ? " " : unit[0] === "&" ? referred(unit) : unit);
const referred = (reference: string) => (parseFragment(reference).childNodes as DefaultTreeAdapterTypes.TextNode[]).map((n) => n.value).join("");

/**
 * Puts `text`, as plain text, in place of run `index`, which has to read `was`. Only what differs between the two is
 * written: character references, line breaks and indents beside it stay. The result is read again, and refused unless
 * this run alone reads differently.
 */
export function replaceRun(html: string, index: number, was: string, text: string): { html: string } | { refused: "changed" | "empty" } {
  const { runs } = readRuns(html), run = runs[index], next = collapsed(text);
  if (!run || run.text !== was) return { refused: "changed" };
  if (!hasWords(next)) return { refused: "empty" };
  const raw = html.slice(run.start, run.end);
  const units = raw.match(PIECES)!, lead = IS_GAP.test(units[0]) ? units.shift()!.length : 0;
  if (IS_GAP.test(units.at(-1)!)) units.pop();
  const reads = units.map(decoded);
  const { first, last, from, to } = differing(reads, next);
  // an "&" that stays right before what changes would take the letters after it for its own, as in "&lt"
  const open = first > 0 && /^&[^;]*$/.test(units[first - 1]) && reads[first - 1] !== " " ? 1 : 0;
  const upTo = (n: number) => run.start + lead + units.slice(0, n).join("").length;
  const changed = html.slice(0, upTo(first - open)) + escaped((open ? reads[first - 1] : "") + next.slice(from, to)) + html.slice(upTo(last));
  const after = readRuns(changed).runs;
  if (after.length !== runs.length || after.some((r, i) => r.text !== (i === index ? next : runs[i].text))) return { refused: "changed" };
  return { html: changed };
}
