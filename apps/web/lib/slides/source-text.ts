// The source-file section of every AI prompt (slides and free pages). Pure, no DB.
import { UserError } from "../errors";
import { sheetsToPrompt } from "../extract/sheets";
import { msg, type Message } from "../i18n/errors";
import { wordsIn } from "../receipt";
import type { SourceFile } from "./sources";
import { internalNames, sentFile } from "./withheld";

/** Total characters of source text allowed per turn across all files; anything over is refused, never cut. */
export const MAX_SOURCE_CHARS = 800_000;

export type PromptSource = { id: string; name?: string; text: string; isImage?: boolean; truncated?: boolean };

export type PreparedSources =
  | { ok: true; files: PromptSource[]; totalChars: number }
  | { ok: false; overflow: PromptSource; message: Message };

export class SourceOverflowError extends UserError {}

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
    : f.pages.map((p) => `[page ${p.page}]\n${p.text}`).join("\n\n") || (f.kind === "image" ? "(image)" : "(empty)");
}

/** Converts stored SourceFile rows into free-page attachments, preserving any legacy truncated-sheet flag. */
export function pageAttachments(sources: SourceFile[]): { id: string; name: string; text: string; isImage: boolean; truncated?: boolean }[] {
  return sources.map((s) => ({
    id: s.id,
    name: s.name ?? "",
    text: sourceBody(s),
    isImage: s.kind === "image",
    ...(s.sheets?.some((sh) => sh.truncated) ? { truncated: true } : {}),
  }));
}

function toPromptSource(f: SourceFile | PromptSource): PromptSource {
  if ("text" in f) return f;
  return {
    id: f.id,
    name: f.name,
    text: sourceBody(f),
    isImage: f.kind === "image",
    ...(f.sheets?.some((s) => s.truncated) ? { truncated: true } : {}),
  };
}

/** Drops later non-image files whose body is identical to an earlier one, so re-uploads are sent only once. */
export function dedupeSources<T extends SourceFile | PromptSource>(sources: T[]): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const f of sources) {
    const isImage = "text" in f ? Boolean(f.isImage) : f.kind === "image";
    const body = "text" in f ? f.text : sourceBody(f);
    if (!isImage && body && body !== "(empty)") {
      if (seen.has(body)) continue;
      seen.add(body);
    }
    kept.push(f);
  }
  return kept;
}

/**
 * Checks whether all deduplicated files fit within `maxChars` without cutting any of them.
 * When they do not, returns the first file that does not fit (or an already-truncated spreadsheet) and the refusal message.
 */
export function prepareSources(sources: (SourceFile | PromptSource)[], maxChars = MAX_SOURCE_CHARS): PreparedSources {
  const files = dedupeSources(sources.map(toPromptSource));
  let totalChars = 0;
  for (const f of files) {
    if (f.truncated || totalChars + f.text.length > maxChars) {
      return { ok: false, overflow: f, message: msg("source.tooLong", { name: f.name?.trim() || f.id }) };
    }
    totalChars += f.text.length;
  }
  return { ok: true, files, totalChars };
}

/**
 * Each file once (deduplicated): a spreadsheet as its cells with addresses, a document as its pages.
 * Never truncates: throws SourceOverflowError if the total exceeds `maxChars`.
 */
export function sourcesText(sources: SourceFile[], maxChars = MAX_SOURCE_CHARS): string {
  if (!sources.length) return "(no source files)";
  const prepared = prepareSources(sources, maxChars);
  if (!prepared.ok) throw new SourceOverflowError(prepared.message);
  return prepared.files
    .map((f) => `<file id=${JSON.stringify(f.id)}${f.name ? ` name=${JSON.stringify(f.name)}` : ""}${f.isImage ? ` image="yes"` : ""}>\n${f.text}\n</file>`)
    .join("\n\n");
}

/**
 * Formats deduplicated attached files for a free-page prompt.
 * Never truncates: throws SourceOverflowError if the total exceeds `maxChars`.
 */
export function attachmentsText(files: PromptSource[], maxChars = MAX_SOURCE_CHARS): string {
  if (!files.length) return "(no attached files)";
  const prepared = prepareSources(files, maxChars);
  if (!prepared.ok) throw new SourceOverflowError(prepared.message);
  return prepared.files
    .map((f) => `<file id=${JSON.stringify(f.id)} name=${JSON.stringify(f.name ?? "")}${f.isImage ? ` image="yes"` : ""}>\n${f.text}\n</file>`)
    .join("\n\n");
}

/** How many deduplicated files a turn is given that have words in them, and how many words, without the notes and addresses put around them. */
export function readOf(sources: SourceFile[]): { files: number; read: number } {
  const words = dedupeSources(sources).map((f) => {
    const text = (f.sheets?.length ? sentFile(f).sheets!.flatMap((s) => Object.values(s.cells).map((c) => c.w ?? String(c.v))) : f.pages.map((p) => p.text)).join("\n");
    return wordsIn(text).length;
  }).filter(Boolean);
  return { files: words.length, read: words.reduce((a, b) => a + b, 0) };
}
