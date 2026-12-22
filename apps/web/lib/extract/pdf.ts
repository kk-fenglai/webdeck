// PDF pages → text, plus a rendering of each page that needs eyes: a scanned page, or a page with a sizeable picture.
import type { PageText } from "@/lib/db/schema";
import { imageMarker, MAX_IMAGE_BYTES, MAX_IMAGES_PER_FILE, normalize, scanMarker, type DocImage } from "./text";
import { passwordProtected } from "./sniff";

/** A page with fewer visible characters than this has no text layer worth keeping: a page number at most. */
const SCAN_MAX_CHARS = 20;
/** Pictures covering less of the page than this are logos and rules. */
const PICTURE_MIN_SHARE = 0.06;
/** Pixels on the long side of a rendered page: an A4 page at about 140 dpi, which keeps 10pt print legible. */
const RENDER_LONG_SIDE = 1600;
/** A page with no text and at least this many drawn paths is text converted to outlines, which also needs eyes. */
const OUTLINED_MIN_PATHS = 50;
/** Image compressions the bundled PDF.js cannot decode (unpdf ships it without the wasm decoders). Black-and-white office scans use the first two. */
const UNDECODABLE = ["/JBIG2Decode", "/CCITTFaxDecode", "/JPXDecode"];
/** Looking for pictures decodes every image on a page, so a long PDF stops looking after this long. */
const LOOK_BUDGET_MS = 20_000;

type Unpdf = typeof import("unpdf");
type Pdf = Awaited<ReturnType<Unpdf["getDocumentProxy"]>>;
type Page = Awaited<ReturnType<Pdf["getPage"]>>;
type CanvasFactory = Awaited<ReturnType<Unpdf["createIsomorphicCanvasFactory"]>>;

/**
 * unreadPages: pages with no text that were not rendered. The file's picture limit or the time ran out, or the page
 * shows nothing and the file holds images that cannot be decoded, so the page is more likely a lost scan than blank.
 */
export async function pdfContent(data: Uint8Array): Promise<{ pages: PageText[]; images: DocImage[]; unreadPages: number[] }> {
  const unpdf = await import("unpdf");
  // without the canvas binary a PDF still gives its text
  const factory = await unpdf.createIsomorphicCanvasFactory(() => import("@napi-rs/canvas")).catch(() => null);
  let pdf: Pdf;
  try {
    // verbosity 0: PDF.js warnings quote font names and other content of the file, and would go to the server log
    pdf = await unpdf.getDocumentProxy(new Uint8Array(data), { verbosity: 0, ...(factory && { CanvasFactory: factory }) });
  } catch (e) {
    if ((e as Error)?.name === "PasswordException") throw passwordProtected();
    throw e;
  }
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const lossy = UNDECODABLE.some((filter) => bytes.includes(filter));
  try {
    const { text } = await unpdf.extractText(pdf, { mergePages: false });
    const { OPS } = await unpdf.getResolvedPDFJS();
    const pages: PageText[] = [], images: DocImage[] = [], unreadPages: number[] = [];
    const deadline = Date.now() + LOOK_BUDGET_MS;
    for (let n = 1; n <= pdf.numPages; n++) {
      const words = normalize(text[n - 1] ?? "");
      const scanned = words.replace(/\s/g, "").length < SCAN_MAX_CHARS;
      const looking = factory !== null && images.length < MAX_IMAGES_PER_FILE && Date.now() < deadline;
      const shot = looking ? await pictureOf(await pdf.getPage(n), OPS, factory, scanned) : null;
      if (shot) {
        const id = images.length + 1;
        images.push({ id, ...shot, pdfPage: { number: n, scanned } });
        pages.push({ page: n, text: scanned ? scanMarker(id) : `${words}\n${imageMarker(id)}` });
      } else if (words) {
        pages.push({ page: n, text: words });
      } else if (!looking || lossy) {
        unreadPages.push(n);
      }
    }
    return { pages, images, unreadPages };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** The page as an image when pictures cover enough of it, or when it has no text and is drawn out of paths. Else null. */
async function pictureOf(page: Page, OPS: Record<string, number>, factory: CanvasFactory, wordless: boolean): Promise<Pick<DocImage, "mime" | "data"> | null> {
  try {
    const { share, paths } = await drawn(page, OPS);
    return share >= PICTURE_MIN_SHARE || (wordless && paths >= OUTLINED_MIN_PATHS) ? await render(page, factory) : null;
  } catch {
    return null;
  } finally {
    page.cleanup();
  }
}

/** share: how much of the page images cover, counted from the scale each is drawn at, so a scan cut into strips adds up. paths: how many paths are drawn. */
async function drawn(page: Page, OPS: Record<string, number>): Promise<{ share: number; paths: number }> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const [x0, y0, x1, y1] = page.view;
  // an image fills the unit square, so the area it is drawn on is the determinant of the transform in force
  let det = 1, covered = 0, paths = 0;
  const saved: number[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i], args = argsArray[i] as number[];
    if (fn === OPS.save) saved.push(det);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) det = saved.pop() ?? det;
    else if (fn === OPS.transform) det *= args[0] * args[3] - args[1] * args[2];
    else if (fn === OPS.paintFormXObjectBegin) { saved.push(det); const m = args[0] as unknown as number[] | null; if (m) det *= m[0] * m[3] - m[1] * m[2]; }
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) { if (!undecoded(page, argsArray[i][0])) covered += Math.abs(det); }
    else if (fn === OPS.constructPath) paths++;
  }
  return { share: covered / Math.abs((x1 - x0) * (y1 - y0)), paths };
}

/** PDF.js hands out null for an image it could not decode, and would draw nothing for it. */
function undecoded(page: Page, id: unknown): boolean {
  if (typeof id !== "string") return false;
  const objs = id.startsWith("g_") ? page.commonObjs : page.objs;
  try { return objs.has(id) && objs.get(id) === null; } catch { return false; }
}

async function render(page: Page, factory: CanvasFactory): Promise<Pick<DocImage, "mime" | "data"> | null> {
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, RENDER_LONG_SIDE / Math.max(size.width, size.height)) });
  const canvases = new factory({});
  const drawing = canvases.create(viewport.width, viewport.height);
  try {
    // PDF.js types its Node canvas as the browser's
    await page.render({ canvas: drawing.canvas as HTMLCanvasElement, canvasContext: drawing.context as CanvasRenderingContext2D, viewport }).promise;
    const canvas = drawing.canvas as unknown as import("@napi-rs/canvas").Canvas;
    const png = await canvas.encode("png");
    if (png.length <= MAX_IMAGE_BYTES) return { mime: "image/png", data: new Uint8Array(png) };
    // a colour scan is too big as PNG at this size; JPEG keeps the resolution, which reading needs more
    const jpeg = await canvas.encode("jpeg", 80);
    return jpeg.length <= MAX_IMAGE_BYTES ? { mime: "image/jpeg", data: new Uint8Array(jpeg) } : null;
  } finally {
    canvases.destroy(drawing);
  }
}
