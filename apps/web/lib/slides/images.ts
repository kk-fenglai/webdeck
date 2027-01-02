// Server-side helpers for slide photos: reuses free-page `pageImages` storage and signed `/api/pages/img/[token]` URLs.
import { imageTokenExp } from "@/lib/pages/doc";
import { rasterMime } from "@/lib/pages/image-bytes";
import { signImageToken } from "@/lib/pages/image-url";
import { allImageIds, hydrateSlideImages, withoutImageNotes } from "@/lib/pages/slots";
import { appUrl } from "@/lib/urls";
import type { PictureLoader } from "./pdf";

export const PDF_IMAGE_HOST = "https://page-images.invalid/";
export const SLIDE_IMAGE_TTL = 24 * 60 * 60_000;

export type DeckImageRow = { id: string; key: string; mime: string };

export type SlideImageIo = {
  ownedImages(deckId: string, ids?: string[]): Promise<DeckImageRow[]>;
  readObject(key: string, signal?: AbortSignal): Promise<{ data: Uint8Array; mime: string | null } | null>;
};

const defaultIo: SlideImageIo = {
  async ownedImages(deckId, ids) {
    if (ids && ids.length === 0) return [];
    const [{ db }, { pageImages }, { and, eq, inArray }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema"), import("drizzle-orm")]);
    const where = ids ? and(eq(pageImages.deckId, deckId), inArray(pageImages.id, ids)) : eq(pageImages.deckId, deckId);
    return db.select({ id: pageImages.id, key: pageImages.key, mime: pageImages.mime }).from(pageImages).where(where);
  },
  async readObject(key, signal) {
    const { getObject } = await import("@/lib/storage");
    const got = await getObject(key, signal);
    return got ? { data: got.data, mime: got.mime ?? null } : null;
  },
};

/** Returns signed `/api/pages/img/[token]` URLs for stored images belonging to `deckId`. */
export async function signDeckImages(
  deckId: string,
  o: { ids?: string[]; ttlMs?: number; pub?: string; now?: number } = {},
  io: Pick<SlideImageIo, "ownedImages"> = defaultIo,
): Promise<Record<string, string>> {
  const rows = await io.ownedImages(deckId, o.ids);
  if (!rows.length) return {};
  const now = o.now ?? Date.now();
  const exp = imageTokenExp(now + (o.ttlMs ?? SLIDE_IMAGE_TTL), now);
  const entries = await Promise.all(rows.map(async (r) =>
    [r.id, appUrl(`/api/pages/img/${await signImageToken(r.id, exp, o.pub)}`)] as const));
  return Object.fromEntries(entries);
}

/** Replaces `<img data-wd-img="...">` tags owned by `deckId` with signed `/api/pages/img/[token]` URLs. */
export async function hydrateDeckHtml(
  html: string,
  deckId: string,
  o: { ttlMs?: number; pub?: string; stripNotes?: boolean; now?: number } = {},
  io: Pick<SlideImageIo, "ownedImages"> = defaultIo,
): Promise<string> {
  const ids = allImageIds(html);
  if (!ids.length) return o.stripNotes ? withoutImageNotes(html) : html;
  const urls = await signDeckImages(deckId, { ids, ttlMs: o.ttlMs, pub: o.pub, now: o.now }, io);
  return hydrateSlideImages(html, urls, { stripNotes: o.stripNotes });
}

/** Inlines owned `<img data-wd-img="...">` images as base64 `data:` URLs for standalone HTML downloads. */
export async function inlineDeckImages(
  html: string,
  deckId: string,
  o: { stripNotes?: boolean; signal?: AbortSignal } = {},
  io: SlideImageIo = defaultIo,
): Promise<string> {
  const ids = allImageIds(html);
  if (!ids.length) return o.stripNotes ? withoutImageNotes(html) : html;
  const rows = await io.ownedImages(deckId, ids);
  const entries = await Promise.all(rows.map(async (r): Promise<readonly [string, string] | null> => {
    const obj = await io.readObject(r.key, o.signal);
    const mime = rasterMime(r.mime) ?? rasterMime(obj?.mime);
    if (!obj || !mime) return null;
    return [r.id, `data:${mime};base64,${Buffer.from(obj.data).toString("base64")}`] as const;
  }));
  const urls = Object.fromEntries(entries.filter((e): e is readonly [string, string] => e !== null));
  return hydrateSlideImages(html, urls, { stripNotes: o.stripNotes });
}

/**
 * Rewrites owned `<img data-wd-img="...">` tags to `https://page-images.invalid/<id>` and wraps `baseLoader`
 * so headless Chromium (`offline: true`) loads slide photos straight from object storage without hitting the network.
 */
export async function pdfDeckImages(
  html: string,
  deckId: string,
  baseLoader: PictureLoader,
  o: { signal?: AbortSignal } = {},
  io: SlideImageIo = defaultIo,
): Promise<{ html: string; loadPicture: PictureLoader }> {
  const ids = allImageIds(html);
  if (!ids.length) return { html: withoutImageNotes(html), loadPicture: baseLoader };
  const rows = await io.ownedImages(deckId, ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const urls = Object.fromEntries(rows.map((r) => [r.id, `${PDF_IMAGE_HOST}${encodeURIComponent(r.id)}`]));
  const hydrated = hydrateSlideImages(html, urls, { stripNotes: true });
  const loadPicture: PictureLoader = async (url) => {
    if (!url.startsWith(PDF_IMAGE_HOST)) return baseLoader(url);
    const id = decodeURIComponent(url.slice(PDF_IMAGE_HOST.length));
    const row = byId.get(id);
    if (!row) return null;
    const obj = await io.readObject(row.key, o.signal);
    const type = rasterMime(row.mime) ?? rasterMime(obj?.mime) ?? undefined;
    return obj && type ? { data: obj.data, type } : null;
  };
  return { html: hydrated, loadPicture };
}
