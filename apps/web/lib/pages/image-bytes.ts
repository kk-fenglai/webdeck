// Page images are served from WebDeck's own origin, so only raster types get in: an SVG (or anything a browser could
// render as a document) would run its scripts with the viewer's cookies.
import { UserError } from "@/lib/errors";
import { fetchPublic, type FetchOptions } from "@/lib/net/public-fetch";
import { msg } from "@/lib/i18n/errors";

const RASTER = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"] as const;
export type RasterMime = (typeof RASTER)[number];
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const TOO_BIG = msg("image.tooBig", { n: MAX_IMAGE_BYTES / 1024 / 1024 });

export type ImageBytes = { data: Uint8Array; mime: string };

/** The raster type a content type names, without parameters; null for anything else. */
export function rasterMime(type: string | null | undefined): RasterMime | null {
  const t = type?.split(";")[0].trim().toLowerCase();
  return RASTER.find((r) => r === t) ?? null;
}

/** The image with its normalized raster type. Throws when the type is not raster or the size is 0 or over the cap. */
export function checkImage(img: ImageBytes): { data: Uint8Array; mime: RasterMime } {
  const mime = rasterMime(img.mime);
  if (!mime) throw new UserError(msg("image.type", { mime: img.mime }));
  if (img.data.byteLength === 0) throw new UserError(msg("image.empty"));
  if (img.data.byteLength > MAX_IMAGE_BYTES) throw new UserError(TOO_BIG);
  return { data: img.data, mime };
}

/** Reads the image an image model returned: a base64 data URL, or a public http(s) URL. `fetchOpts` is for tests. */
export async function readImageUrl(url: string, fetchOpts: Partial<FetchOptions> = {}): Promise<{ data: Uint8Array; mime: RasterMime }> {
  const inline = /^data:([^;,]+);base64,([\s\S]*)$/.exec(url);
  if (inline) {
    // Refuse before decoding: 4 base64 characters carry 3 bytes.
    if (inline[2].length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) throw new UserError(TOO_BIG);
    return checkImage({ data: new Uint8Array(Buffer.from(inline[2], "base64")), mime: inline[1] });
  }
  const r = await fetchPublic(url, { maxBytes: MAX_IMAGE_BYTES, timeoutMs: 60_000, ...fetchOpts });
  if (r.status !== 200) throw new UserError(msg("image.download", { status: r.status }));
  return checkImage({ data: r.data, mime: r.contentType ?? "" });
}
