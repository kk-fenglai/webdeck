// Pictures and scanned pages in an uploaded file → what they say, written into the file's page text.
import type { FileKind, PageText } from "@/lib/db/schema";
import { extractContent, imageDescription, readablePages, type DocImage } from "@/lib/extract/text";
import type { SheetCells } from "@/lib/extract/sheets";
import { aiAvailable, describeAiError, describeImage, logRun, MOCK, VISION_MODEL, type CallOpts } from "./client";
import { type Message } from "@/lib/i18n/errors";

const IN_FLIGHT = 4;
/** For all the pictures of one file: the upload request waits for them. */
const BUDGET_MS = 90_000;
/** A picture may be sent again until this long after the first, so that its answer still fits the budget. */
const RETRY_MS = 60_000;

const RULES = `- Never guess text you cannot read; say it is unreadable.
- Answer in the language most of the text in the image is written in, or in Chinese if it has no text. File names and product names in another language do not change that.
- Plain text, no Markdown.`;

const DESCRIBE = `You read one image taken from a document someone uploaded, and write what it says so that a writer who cannot see the image can use it.

- Transcribe the text that matters.
- Say what the image shows in one or two sentences.
- Say what any annotation points at (circles, arrows, highlights), for example "the red circle marks the option …".
- A screenshot: give the title of the front window or dialog, the text in it that the reader needs, and the control to act on. Leave out windows behind it, menus, toolbars and long lists the step does not use.
- A chart or table: give the numbers exactly as shown.
${RULES}
- As short as carries the information, at most about 100 words.
- If the image is decorative and carries no information (a logo, a divider, a stock photo), reply with exactly SKIP.`;

const TRANSCRIBE = `You read one scanned page of a document someone uploaded, and write out its text so that a writer who cannot see the page has all of it.

- Transcribe every word on the page, in reading order, in the language it is written in. Do not summarize, translate, correct or comment.
- Keep headings, paragraphs and list items on lines of their own.
- A table: one line per row, cells separated by " | ". Give numbers exactly as shown.
- A stamp, signature, handwriting or picture: say what it is in square brackets where it sits, with any text you can read in it.
${RULES}
- If the page is blank, reply with exactly SKIP.`;

/** How one image is read: a picture gets a short description, a scanned page its full text. */
const MODES = {
  picture: { system: DESCRIBE, maxTokens: 700, about: (name: string) => `This image is from the file "${name}".` },
  figures: {
    system: DESCRIBE, maxTokens: 700,
    about: (name: string, page?: number) => `This image is page ${page} of the PDF "${name}", rendered whole. The text of the page is already extracted, so do not repeat it. Describe only the pictures, charts and diagrams on the page. If they carry no information, reply with exactly SKIP.`,
  },
  scan: { system: TRANSCRIBE, maxTokens: 4096, about: (name: string, page?: number) => `This image is page ${page} of the scanned PDF "${name}".` },
};
const modeOf = (image: DocImage) => MODES[image.pdfPage ? (image.pdfPage.scanned ? "scan" : "figures") : "picture"];

type Ctx = { orgId: string; userId: string; name: string };

/**
 * Reads an uploaded file: its text, a description of each picture where the picture sits, and the text of each
 * scanned page. kind is what the bytes are, which is the kind to store. Vision failing never fails the upload, but a
 * file that gives no text at all throws UnreadableFile.
 */
export async function readUpload(data: Uint8Array, name: string, who: { orgId: string; userId: string }): Promise<{ kind: FileKind; pages: PageText[]; sheets: SheetCells[] | null }> {
  const content = await extractContent(data, name);
  return { kind: content.kind, pages: readablePages(content, await describeImages(content.images, { ...who, name })), sheets: content.sheets };
}

/** Image id → description. A picture the model could not read, or called decorative, has no entry. */
export async function describeImages(images: DocImage[], ctx: Ctx): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!images.length || !aiAvailable()) return out;
  const started = Date.now();
  const usage = { input_tokens: 0, output_tokens: 0 };
  const errors: Message[] = [];
  const signal = AbortSignal.timeout(BUDGET_MS);
  const queue = [...images];
  await Promise.all(Array.from({ length: IN_FLIGHT }, async () => {
    for (let image = queue.shift(); image; image = queue.shift()) {
      try {
        const description = imageDescription(MOCK ? `（模拟）第 ${image.id} 张图片的说明` : await describe(image, ctx.name, usage, { signal, retryUntil: started + RETRY_MS, at: { stage: "vision", model: VISION_MODEL } }));
        if (description) out.set(image.id, description);
      } catch (e) {
        errors.push(describeAiError(e, { stage: "vision", model: VISION_MODEL, afterMs: Date.now() - started }));
      }
    }
  }));
  await logRun({
    orgId: ctx.orgId, userId: ctx.userId, kind: "extract", model: MOCK ? "mock" : VISION_MODEL,
    input: { file: ctx.name, images: images.length, scannedPages: images.filter((i) => i.pdfPage?.scanned).length, described: out.size, failed: errors.length },
    usage: MOCK ? null : usage, durationMs: Date.now() - started,
    status: errors.length === images.length ? "failed" : "ok", error: errors[0],
  });
  return out;
}

async function describe(image: DocImage, name: string, usage: { input_tokens: number; output_tokens: number }, call: CallOpts): Promise<string> {
  const mode = modeOf(image);
  const r = await describeImage({ system: mode.system, text: mode.about(name, image.pdfPage?.number), mime: image.mime, data: image.data, maxTokens: mode.maxTokens, ...call });
  usage.input_tokens += r.usage?.input_tokens ?? 0;
  usage.output_tokens += r.usage?.output_tokens ?? 0;
  return r.text;
}
