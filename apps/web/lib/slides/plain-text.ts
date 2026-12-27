// Text written elsewhere, a document or a mail, on its way onto a slide. Pure; runs in the browser.
import { buildDeck, decodeEntities } from "../../../../packages/deck/src/markdown";
import { inlineMarkdown } from "../inline-edit";

/** A line with more signs than this keeps the backslash before each of them: every one that is tried is one more look at the line. */
const MAX_TRIED = 60;
const escaped = (line: string) => inlineMarkdown({ nodeType: 1, textContent: line, childNodes: [{ nodeType: 3, textContent: line, childNodes: [] }] });

/**
 * The slides' own marks are looked for outside of Markdown, also from one line to the next. The studio does so in the
 * finished page, where a backslash is gone, so there one of the two brackets is written as its number.
 */
const unmarked = (line: string) => line
  .replace(/\\?<!--/g, "<\\!--")
  .replace(/\\?\[(?=\\?\[(?:待补充|TODO|To confirm))/g, "&#91;")
  .replace(/\{(?=\{(?:src|v|chart)[:：])/g, "&#123;");

const flat = (text: string) => text.replace(/\s/g, "");
function shows(markdown: string, line: string): boolean {
  const { html } = buildDeck(markdown, { for: "readers", themeCss: () => "" });
  const text = html.slice(html.indexOf(">", html.indexOf("<section")) + 1, html.indexOf("</main>")).replace(/<[^>]+>/g, "");
  // a browser shows a sign for many more names, such as "&copy;", than decodeEntities knows
  return !/&(?!(?:amp|lt|gt|quot);)[A-Za-z]\w*;/.test(text) && flat(decodeEntities(text)) === flat(line);
}

/** One line as Markdown that shows every character of it, with as few signs added as that takes. */
function plainLine(line: string): string {
  if (!line) return line;
  const bare = unmarked(line);
  if (shows(bare, line)) return bare;
  const usual = unmarked(escaped(line));
  // an address takes in signs that stand right behind it; with its own signs escaped it is no address, and still says the same
  let least = shows(usual, line) ? usual : unmarked(line.replace(/[!-/;-@[-`|~]/g, "\\$&"));
  if (least.split("\\").length > MAX_TRIED) return least;
  for (let at = least.indexOf("\\"); at >= 0;) {
    const without = least.slice(0, at) + least.slice(at + 1);
    if (unmarked(without) === without && shows(without, line)) { least = without; at = least.indexOf("\\", at); }
    else at = least.indexOf("\\", at + 2);
  }
  return least;
}

/** Plain text as Markdown that shows every character of it, each line a paragraph. A line that says only "---" parts two slides. Text that begins with a heading is Markdown already. */
export function plainMarkdown(text: string): string {
  if (text.startsWith("# ")) return text;
  return text.split(/\r\n|\r|\n/)
    .map((line) => (/^---\s*$/.test(line) ? "---" : plainLine(line.replace(/\u200b/g, "").trim())))
    .filter(Boolean).join("\n\n")
    // before the first slide it would part nothing, and what follows could be read as the settings of the slides
    .replace(/^(?:---\n\n)+/, "");
}
