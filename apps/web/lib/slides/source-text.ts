// The source-file section of the report prompt. Pure, no DB.
import { sheetsToPrompt } from "../extract/sheets";
import type { SourceFile } from "./sources";

/** Ends the source text when it was cut to fit; the system prompt tells the model what it means. */
export const SOURCE_TRUNCATED = "(来源文字过长，后面的内容没有发送)";

/** About 120k characters of source text per turn; the rest is cut and marked with SOURCE_TRUNCATED. */
export const MAX_SOURCE_CHARS = 120_000;

/** One file's text for a prompt: a spreadsheet as its cells with addresses, a document as its pages. */
export function sourceBody(f: SourceFile): string {
  return f.sheets?.length
    ? `Sheets (cell address = shown text):\n${sheetsToPrompt(f.sheets)}`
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
