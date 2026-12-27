// Text written elsewhere, a document or a mail, on its way onto a slide. Pure; runs in the browser.
import { inlineMarkdown } from "../inline-edit";

/** Signs of the slides' own, such as a placeholder or a comment, are looked for before a backslash counts. */
const asCharacters = (line: string) => line.replace(/([{[])(?=\1)/g, (sign) => `&#${sign.charCodeAt(0)};`).replace(/\\(.)/g, (escaped, sign) => (sign === "<" ? "&lt;" : sign === "[" ? "&#91;" : escaped));

/** Plain text as Markdown that shows every character of it, each line a paragraph. A line that says only "---" parts two slides. Text that begins with a heading is Markdown already. */
export function plainMarkdown(text: string): string {
  if (text.startsWith("# ")) return text;
  return text.split(/\r\n|\r|\n/)
    .map((line) => (/^---\s*$/.test(line) ? "---" : asCharacters(inlineMarkdown({ nodeType: 1, textContent: line, childNodes: [{ nodeType: 3, textContent: line, childNodes: [] }] }))))
    .filter(Boolean).join("\n\n")
    // before the first slide it would part nothing, and what follows could be read as the settings of the slides
    .replace(/^(?:---\n\n)+/, "");
}
