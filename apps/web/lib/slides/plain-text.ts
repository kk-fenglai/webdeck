// Text written elsewhere, a document or a mail, on its way into the slides' text. Pure; runs in the browser.
import { buildDeck, codeLines, decodeEntities } from "../../../../packages/deck/src/markdown";
import { inlineMarkdown, unmarked } from "../inline-edit";

/** A line with more signs than this keeps all of them: every one that is tried is one more look at the line. */
const MAX_TRIED = 60;
/** Stands for pasted text on a trial page: a letter that nobody writes. */
const X = "\ue000";
/** Ends whatever a mark leaves open, which a later slide or line could do as well. */
const ENDS = "\n\n]] }} -->";
/** Has no width. Beside it bold text ends as beside a letter, which it does not between a sign and a letter. */
const NOTHING = "\u200b";
const SIGNS = /[!-/:-@[-`{-~]/g;
const EDGE = /^(?:---|\?\?\?)[ \t]*$/;

const flat = (text: string) => text.replace(/\s/g, "");
const numbered = (text: string) => Array.from(text, (c) => `&#${c.codePointAt(0)};`).join("");
const written = (line: string) => inlineMarkdown({ nodeType: 1, textContent: line, childNodes: [{ nodeType: 3, textContent: line, childNodes: [] }] });

/** The text on the page and the kinds of its tags, without the links that addresses become. */
function page(markdown: string, who: "readers" | "studio"): string {
  const { html } = buildDeck(`\n${markdown}`, { ...(who === "studio" ? { for: who, editable: true } : { for: who }), themeCss: () => "" });
  return flat(html.slice(html.indexOf("<main"), html.indexOf("</main>")).replaceAll(NOTHING, "")
    .replace(/<\/?a\b[^>]*>/g, "").replace(/<(\/?[\w-]+)(?:[^>]*? class="([^"]*)")?[^>]*>/g, "\u0001$1 $2\u0002")
    // a browser shows a sign for many more names, such as "&copy;", than decodeEntities knows
    .replace(/&(?!(?:amp|lt|gt|quot);)(?=[A-Za-z]\w*;)/g, "\u0003").replace(/&#?\w+;/g, decodeEntities));
}
/** The trial page of a line that stands alone, which is the same each time. */
let paragraph: string | undefined;
const words = (seen: string) => seen.replace(/\u0001[^\u0002]*\u0002/g, "");

/** How many of the last of `before` and the first of `after`, lines both, are read together with the place between them. */
function near(before: string[], after: string[]): [number, number] {
  let from = before.length - 1;
  // what is indented can belong to a list above it, also over an empty line
  while (from > 0 && !EDGE.test(before[from - 1]) && (before[from - 1].trim() || !before[from].trim() || /^\s/.test(before[from]))) from--;
  const to = after.findIndex((line, i) => i > 0 && (!line.trim() || EDGE.test(line)));
  return [from, to < 0 ? after.length : to];
}

/** One line as Markdown that shows every character of it between `left` and `right`, as a letter would stand there, with as few signs added as that takes. */
function plainLine(line: string, left = "", right = ""): string {
  const alone = !left && !right;
  const seen = (put: string, who: "readers" | "studio", ends: string) => page(left + put + right + ends, who);
  const was = alone ? "" : seen("", "readers", "");
  // what stands beside it can hang on whether it begins and ends with a letter, a sign or a space
  const letter = (alone ? [] : [X, `。${X}。`, ` ${X} `, `。${X}`, `${X}。`]).find((x) => seen(x, "readers", "").replace(flat(x), "") === was) ?? X;
  const ends = alone || !words(seen(letter, "readers", ENDS)).includes(X) ? "" : ENDS;
  const wants = (["readers", "studio"] as const).slice(0, alone ? 1 : 2).map((who) => [who, (alone ? paragraph ??= page(X, who) : seen(letter, who, ends)).replace(flat(letter), () => flat(line))] as const);
  const same = (put: string) => unmarked(put) === put && wants.every(([who, want]) => seen(put, who, ends) === want);
  const bare = unmarked(line);
  if (same(bare)) return bare;
  // in the middle of an address or of a mark the rest cannot always stay as it was: then every word does, or else the pasted ones
  const there = (put: string) => unmarked(put) === put && wants.every(([who, want]) => words(seen(put, who, ends)) === words(want));
  const shown = (put: string) => unmarked(put) === put && wants.every(([who]) => words(seen(put, who, ends)).includes(flat(line)));
  const usual = unmarked(line.replace(/\S(?:[^]*\S)?/, written)), every = unmarked(line.replace(/[!-/;-@[-`|~]/g, "\\$&"));
  const number = line.replace(SIGNS, numbered).replace(/^\s*[^\s&]|[^\s;]\s*$/gu, numbered);
  // an address on the left takes in all that follows it without a space
  const ways = [bare, usual, every, number, ...[" ", NOTHING].flatMap((c) => [usual, every, number].map((way) => `${c}${way}${c === " " ? "" : c}`))];
  const fits = [same, there].find((one) => ways.some(one)) ?? shown;
  let least = ways.find(fits) ?? line;
  if ((least.match(/\\|&#/g)?.length ?? 0) > MAX_TRIED) return least;
  for (let at = 0; at < least.length;) {
    const sign = /^(?:\\|\u200b|&#(\d+);)/.exec(least.slice(at));
    if (!sign) { at++; continue; }
    const without = least.slice(0, at) + (sign[1] ? String.fromCodePoint(+sign[1]) : "") + least.slice(at + sign[0].length);
    if (fits(without)) { least = without; if (sign[1]) at++; } else at += sign[0] === "\\" ? 2 : sign[0].length;
  }
  return least;
}

/**
 * The box's text with `text`, plain text from elsewhere, in place of what stands from `from` to `to`, and where the caret
 * goes. One rule for every place: the text shows as one plain letter would show there. So every character of it is seen,
 * each line on a line of its own, and what stood there before stays as it was. A line that says only "---" parts two
 * slides. Null, it goes in as it is: it begins with a heading and so is Markdown already, or it goes into a block of code.
 */
export function pastePlain(box: string, from: number, to: number, text: string): { text: string; caret: number } | null {
  if (text.startsWith("# ")) return null;
  let before = box.slice(0, from).split("\n"), after = box.slice(to).split("\n");
  if (codeLines([...before.slice(0, -1), before.at(-1) + X + after[0], ...after.slice(1)])[before.length - 1]) return null;
  const lines = text.replace(/\r\n?/g, "\n").replaceAll(NOTHING, "").split("\n");
  const pieces = lines.filter((line) => line.trim());
  const named = [...before.slice(0, -1), ...after.slice(1)].filter((line) => /^ {0,3}\[[^\]]+\]:/.test(line)).map((line) => `\n\n${line}`).join("");

  const [top, end] = near(before, after);
  let left = before.slice(top).join("\n"), right = after.slice(0, end).join("\n");
  const seen = page(left + X + right + named, "readers");
  const within = (tag: string) => new RegExp(`\u0001${tag}\u0002(?:(?!\u0001/${tag.replace(/wd-.*/, "")}\u0002)[^])*${X}`).test(seen);
  let row = before.at(-1)!, rest = after[0], alone = false;
  const block = `${left}${right}`.split("\n"), at = before.length - 1 - top, under = block.findIndex((line) => /^[\s|:-]*-[\s|:-]*$/.test(line) && line.includes("|"));
  if (under > 0 && page(`${left}${right}`, "readers").includes("\u0001table\u0002") && at >= under - 1 && (at === under || (!row.trim() && /^\s*\|/.test(rest)) || (/\|\s*$/.test(row) && !words(seen).includes(X)))) {
    // beside a row of a table there is no cell to stand in: above the table, or below it
    if (at >= under || row.trim()) { before = [...before.slice(0, -1), row + rest, ...after.slice(1, end), ""]; after = ["", ...after.slice(end)]; row = rest = ""; }
    alone = true;
  } else if (["td", "th"].some(within)) {
    let put = "";
    for (const [i, piece] of pieces.entries()) {
      const more = i < pieces.length - 1 ? "<br>" : "";
      put += plainLine(pieces.length > 1 ? piece.trim() : piece, left + put, more + right + named) + more;
    }
    return whole(before, put, after);
  } else if (!words(seen).includes(X) || ["code", "pre", "spanwd-todo", "spanwd-src"].some(within)) return whole(before, pieces.join(" "), after);

  const code = /^\s*(?:```|~~~)/.test(rest);
  const starts = alone || !lines[0].trim() || (!row.trim() && (!rest.trim() || code || lines.length > 1));
  const ends = alone || (lines.length > 1 && !lines.at(-1)!.trim()) || ((!rest.trim() || code) && (starts || pieces.length > 1));
  if (starts && !row.trim()) before = [...before.slice(0, -1), ""];
  if (starts) left = "";
  if (ends) right = "";
  const last = pieces.length - 1;
  const puts = pieces.map((piece, i) => {
    const first = i > 0 || starts, final = i < last || ends, line = first ? (final ? piece.trim() : piece.trimStart()) : final ? piece.trimEnd() : piece;
    return first && final && line === "---" ? line : plainLine(line, i ? "" : left, (i < last ? "" : right) + named);
  });
  // before the first slide a "---" would part nothing, and what follows could be read as the settings of the slides
  while (puts.length > 1 && puts[0] === "---" && !before.join("").trim()) puts.shift();
  const gap = (one: string, two: string) => (one.trim() ? two : "");
  const lead = starts ? gap(before.join(""), row.trim() ? "\n\n" : before.at(-2)?.trim() ? "\n" : "") : "";
  const tail = ends ? gap(after.join(""), rest.trim() ? "\n\n" : after[1]?.trim() ? "\n" : "") : "";
  return whole(before, lead + puts.join("\n\n"), after, tail);
}

function whole(before: string[], put: string, after: string[], tail = ""): { text: string; caret: number } {
  const left = before.join("\n") + put;
  return { text: left + tail + after.join("\n"), caret: left.length };
}
