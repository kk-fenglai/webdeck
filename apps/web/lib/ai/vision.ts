// Pictures in an uploaded file → what they say, written into the file's page text.
import type { FileKind, PageText } from "@/lib/db/schema";
import { extractContent, fillImages, imageDescription, type DocImage } from "@/lib/extract/text";
import type { SheetCells } from "@/lib/extract/sheets";
import { anthropic, aiAvailable, describeAiError, logRun, maxTokens, MOCK, VISION_MODEL } from "./client";

const IN_FLIGHT = 4;
const MAX_TOKENS = 700;
/** For all the pictures of one file: the upload request waits for them. */
const BUDGET_MS = 90_000;

const SYSTEM = `You read one image taken from a document someone uploaded, and write what it says so that a writer who cannot see the image can use it.

- Transcribe the text that matters. Never guess text you cannot read; say it is unreadable.
- Say what the image shows in one or two sentences.
- Say what any annotation points at (circles, arrows, highlights), for example "the red circle marks the option …".
- A screenshot: give the title of the front window or dialog, the text in it that the reader needs, and the control to act on. Leave out windows behind it, menus, toolbars and long lists the step does not use.
- A chart or table: give the numbers exactly as shown.
- Answer in the language most of the text in the image is written in, or in Chinese if it has no text. File names and product names in another language do not change that.
- Plain text, no Markdown, as short as carries the information, at most about 100 words.
- If the image is decorative and carries no information (a logo, a divider, a stock photo), reply with exactly SKIP.`;

type Ctx = { orgId: string; userId: string; name: string };

/** Extracts an uploaded file and puts a description of each picture where the picture sits. Vision failing never fails the upload. */
export async function readUpload(kind: FileKind, data: Uint8Array, name: string, who: { orgId: string; userId: string }): Promise<{ pages: PageText[]; sheets: SheetCells[] | null }> {
  const { pages, sheets, images } = await extractContent(kind, data, name);
  return { pages: fillImages(pages, await describeImages(images, { ...who, name })), sheets };
}

/** Image id → description. A picture the model could not read, or called decorative, has no entry. */
export async function describeImages(images: DocImage[], ctx: Ctx): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!images.length || !aiAvailable()) return out;
  const started = Date.now();
  const usage = { input_tokens: 0, output_tokens: 0 };
  const errors: string[] = [];
  const signal = AbortSignal.timeout(BUDGET_MS);
  const queue = [...images];
  await Promise.all(Array.from({ length: IN_FLIGHT }, async () => {
    for (let image = queue.shift(); image; image = queue.shift()) {
      try {
        const description = imageDescription(MOCK ? `（模拟）第 ${image.id} 张图片的说明` : await describe(image, ctx.name, usage, signal));
        if (description) out.set(image.id, description);
      } catch (e) {
        errors.push(describeAiError(e));
      }
    }
  }));
  await logRun({
    orgId: ctx.orgId, userId: ctx.userId, kind: "extract", model: MOCK ? "mock" : VISION_MODEL,
    input: { file: ctx.name, images: images.length, described: out.size, failed: errors.length },
    usage: MOCK ? null : usage, durationMs: Date.now() - started,
    status: errors.length === images.length ? "failed" : "ok", error: errors[0],
  });
  return out;
}

async function describe(image: DocImage, name: string, usage: { input_tokens: number; output_tokens: number }, signal: AbortSignal): Promise<string> {
  const response = await anthropic().messages.create({
    model: VISION_MODEL, max_tokens: maxTokens(MAX_TOKENS), system: SYSTEM,
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: image.mime, data: Buffer.from(image.data).toString("base64") } },
      { type: "text", text: `This image is from the file "${name}".` },
    ] }],
  }, { signal, maxRetries: 1 });
  usage.input_tokens += response.usage.input_tokens;
  usage.output_tokens += response.usage.output_tokens;
  return response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
}
