// The source-file section of the report prompt. Pure, no DB.
import { sheetsToPrompt } from "../extract/sheets";
import { wordsIn } from "../receipt";
import type { SourceFile } from "./sources";
import { internalNames, sentFile } from "./withheld";

/** Ends the source text when it was cut to fit; the system prompt tells the model what it means. */
export const SOURCE_TRUNCATED = "(来源文字过长，后面的内容没有发送)";

/** About 120k characters of source text per turn; the rest is cut and marked with SOURCE_TRUNCATED. */
export const MAX_SOURCE_CHARS = 120_000;

/** For the system prompts: a document has no columns to leave out, so the model is asked to. */
export const INTERNAL_RULE = `What a file marks as internal, confidential or not to be shared (内部, 勿外传, "do not share") is for the company alone: leave it out of what readers see, unless the instruction asks for it or the file's text here says that the company included it. When you leave something out for this reason, name it in the reply without its figures. A mark on a whole document does not stop you from using it: then leave out only the details that carry a mark of their own.`;

/** Says at the top of a spreadsheet, where no cut reaches it, what was left out and why. */
function internalNote(f: SourceFile): string {
  const names = internalNames(f.sheets).map((n) => JSON.stringify(n)).join(", ");
  if (!names) return "";
  return f.withInternal
    ? `The company looked at these internal columns or lines and included them: ${names}. Use them where the instruction calls for them.\n`
    : `Left out on purpose, because they look internal to the company: the columns or lines ${names}. They are not missing data. Do not guess or work out their figures, and write nothing about them in the page, no placeholder either. What the page already has stays, unless the instruction asks to remove it. If the instruction needs them, say in the reply that they were left out and can be included beside the file.\n`;
}

/** One file's text for a prompt: a spreadsheet as its cells with addresses, less what is internal; a document as its pages. */
export function sourceBody(f: SourceFile): string {
  return f.sheets?.length
    ? `${internalNote(f)}Sheets (cell address = shown text):\n${sheetsToPrompt(sentFile(f).sheets!)}`
    : f.pages.map((p) => `[page ${p.page}]\n${p.text}`).join("\n\n") || "(empty)";
}

/**
 * Each file once: a spreadsheet as its cells with addresses (its page text is the same cells again, so it is
 * not sent), a document as its pages. The total body is capped at `maxChars`.
 */
export function sourcesText(sources: SourceFile[], maxChars = MAX_SOURCE_CHARS): string {
  if (!sources.length) return "(no source files)";
  let budget = maxChars;
  const parts: string[] = [];
  for (const f of sources) {
    if (budget <= 0) { parts.push(SOURCE_TRUNCATED); break; }
    const body = sourceBody(f);
    const cut = body.length > budget;
    parts.push(`<file id="${f.id}">\n${cut ? `${body.slice(0, budget)}\n${SOURCE_TRUNCATED}` : body}\n</file>`);
    if (cut) break;
    budget -= body.length;
  }
  return parts.join("\n\n");
}

/** How many files a turn is given that have words in them, and how many words, without the notes and addresses put around them. */
export function readOf(sources: SourceFile[], maxChars = MAX_SOURCE_CHARS): { files: number; read: number } {
  let budget = maxChars;
  const words = sources.map((f) => {
    const text = (f.sheets?.length ? sentFile(f).sheets!.flatMap((s) => Object.values(s.cells).map((c) => c.w ?? String(c.v))) : f.pages.map((p) => p.text)).join("\n").slice(0, Math.max(0, budget));
    budget -= text.length;
    return wordsIn(text).length;
  }).filter(Boolean);
  return { files: words.length, read: words.reduce((a, b) => a + b, 0) };
}
