import { closedReason } from "@/lib/gate";
import { appUrl } from "@/lib/urls";
import { pageDocument, pageHeaders, type BadgeLang } from "./frame";
import { signDocToken, signImageToken, verifyDocToken } from "./image-url";
import { allImageIds } from "./slots";

const MAX_IMAGE_TTL = 24 * 60 * 60_000;

/**
 * Absolute URL of one page version's document on the app origin, the only origin the page CSP lets it load images from.
 * Reader URLs name their publication (`pub`), so they stop working when the link is revoked, expires or moves on.
 */
export const pageDocUrl = async (versionId: string, badges: boolean, ttlMs: number, pub?: string, lang?: BadgeLang) =>
  appUrl(`/api/pages/doc/${await signDocToken(versionId, badges, ttlMs, pub, lang)}`);

/**
 * The HTML the doc route serves. Image ids come from model output, so only `owned` ids (images stored for this page's
 * deck) get a signed src; their tokens expire with the document token, and within 24 hours.
 */
export async function servedPage(html: string, owned: ReadonlySet<string>, o: { badges: boolean; lang?: BadgeLang; exp: number; now?: number }): Promise<string> {
  const ttl = Math.min(o.exp - (o.now ?? Date.now()), MAX_IMAGE_TTL);
  const urls = new Map(await Promise.all([...owned].map(async (id) => [id, appUrl(`/api/pages/img/${await signImageToken(id, ttl)}`)] as const)));
  return pageDocument(html, (id) => urls.get(id) ?? null, { badges: o.badges, lang: o.lang });
}

type PublicationState = { revokedAt: Date | null; expiresAt: Date | null; versionId: string };

/** Whether a reader of this publication may still see `versionId`: the link is live (as /p judges it) and still serves that version. */
export const servesVersion = (pub: PublicationState | null, versionId: string, now = new Date()) =>
  !!pub && closedReason(pub, now) === null && pub.versionId === versionId;

export type DocLoader = {
  /** A free page's version (null for other kinds or unknown ids). */
  version(versionId: string): Promise<{ html: string; deckId: string } | null>;
  publication(id: string): Promise<PublicationState | null>;
  /** Which of `ids` are images stored for `deckId`. */
  ownedImages(deckId: string, ids: string[]): Promise<string[]>;
};

const page = (body: string, status = 200) => new Response(body, { status, headers: pageHeaders(appUrl("")) });

/** The doc route's whole answer. The token is the only credential, and every response carries the page headers. */
export async function serveDoc(token: string, load: DocLoader, now = Date.now()): Promise<Response> {
  try {
    const claim = await verifyDocToken(token, now);
    if (!claim) return page("Not found", 404);
    if (claim.pub && !servesVersion(await load.publication(claim.pub), claim.versionId, new Date(now))) return page("Not found", 404);
    const v = await load.version(claim.versionId);
    if (!v) return page("Not found", 404);
    const ids = allImageIds(v.html);
    const owned = new Set(ids.length ? await load.ownedImages(v.deckId, ids) : []);
    return page(await servedPage(v.html, owned, { badges: claim.badges, lang: claim.lang, exp: claim.exp, now }));
  } catch (e) {
    console.error("[webdeck] page doc", e);
    return page("Error", 500);
  }
}
