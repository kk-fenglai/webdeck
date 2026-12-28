// The words of a free page that a person may change by hand: where each unbroken run of them stands in the stored HTML,
// and that HTML with one run changed and every other byte as it was. Server only.
import { parse, parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { collapsed, RUN_MARK } from "./text-messages";

type Run = { start: number; end: number; text: string };

/** Their text is no words on the page, or cannot be clicked. */
const NOT_WORDS = new Set(["script", "style", "title", "textarea", "option", "noscript", "template", "iframe", "xmp", "noembed", "noframes", "plaintext"]);
const SPACE = /[ \t\n\r\f]+/;

/** A run whose place in the source is not certain, as in wrongly nested tags, is left out. `marks`: for each open tag, where its name ends and the runs right inside it. */
function readRuns(html: string): { runs: Run[]; marks: [at: number, runs: number[]][] } {
  const runs: Run[] = [], marks: [number, number[]][] = [];
  const walk = (node: DefaultTreeAdapterTypes.ParentNode) => {
    const tag = "sourceCodeLocation" in node ? (node as DefaultTreeAdapterTypes.Element).sourceCodeLocation?.startTag : undefined;
    const inside: number[] = [];
    for (const child of node.childNodes) {
      if (child.nodeName === "#text") {
        const { value, sourceCodeLocation: at } = child as DefaultTreeAdapterTypes.TextNode, text = collapsed(value);
        if (!text || !tag || !at || /<[a-z/!?]/i.test(html.slice(at.startOffset, at.endOffset))) continue;
        inside.push(runs.push({ start: at.startOffset, end: at.endOffset, text }) - 1);
      } else if ("childNodes" in child && !NOT_WORDS.has(child.nodeName)) walk(child);
    }
    if (tag && inside.length) marks.push([tag.startOffset + /^<[^\s/>]*/.exec(html.slice(tag.startOffset, tag.endOffset))![0].length, inside]);
  };
  walk(parse(html, { sourceCodeLocationInfo: true }));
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

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");
const decoded = (unit: string) => (unit[0] === "&" ? collapsedText(unit) : SPACE.test(unit) ? " " : unit);
const collapsedText = (reference: string) => (parseFragment(reference).childNodes as DefaultTreeAdapterTypes.TextNode[]).map((n) => n.value).join("");

/**
 * Puts `text`, as plain text, in place of run `index`, which has to read `was`. Only what differs between the two is
 * written: character references, line breaks and indents beside it stay. The result is read again, and refused unless
 * this run alone reads differently.
 */
export function replaceRun(html: string, index: number, was: string, text: string): { html: string } | { refused: "changed" | "empty" } {
  const { runs } = readRuns(html), run = runs[index], next = collapsed(text);
  if (!run || run.text !== was) return { refused: "changed" };
  if (!next) return { refused: "empty" };
  const raw = html.slice(run.start, run.end);
  const lead = /^[ \t\n\r\f]*/.exec(raw)![0].length, tail = /[ \t\n\r\f]*$/.exec(raw)![0].length;
  const units = raw.slice(lead, raw.length - tail).match(/[ \t\n\r\f]+|&#?\w+;?|[^]/g)!, reads = units.map(decoded);
  let first = 0, from = 0, last = units.length, to = next.length;
  while (first < last && next.startsWith(reads[first], from)) from += reads[first++].length;
  while (last > first && to - reads[last - 1].length >= from && next.endsWith(reads[last - 1], to)) to -= reads[--last].length;
  const start = run.start + lead;
  const changed = html.slice(0, start + units.slice(0, first).join("").length) + escaped(next.slice(from, to)) + html.slice(start + units.slice(0, last).join("").length);
  const after = readRuns(changed).runs;
  if (after.length !== runs.length || after.some((r, i) => r.text !== (i === index ? next : runs[i].text))) return { refused: "changed" };
  return { html: changed };
}
