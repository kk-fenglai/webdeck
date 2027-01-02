import { stripComments } from "@webdeck/deck";
import { htmlLang } from "@/lib/content-lang";
import { logFailure } from "@/lib/errors";
import { closedReason } from "@/lib/gate";
import { pagePrivacyNote } from "@/lib/privacy-note";
import { appUrl } from "@/lib/urls";
import { keepsInBrowser, pageDocument, pageHeaders, type BadgeLang } from "./frame";
import { signDocToken, signImageToken, verifyDocToken } from "./image-url";
import { allImageIds, withoutImageNotes } from "./slots";
import { parseQuestions } from "./survey";

const MAX_IMAGE_TTL = 24 * 60 * 60_000;
const IMAGE_EXP_STEP = 15 * 60_000;

/**
 * Absolute URL of one page version's document on the app origin, the only origin the page CSP lets it load images from.
 * Reader URLs name their publication (`pub`), so they stop working when the link is revoked, expires or moves on.
 */
export const pageDocUrl = async (versionId: string, badges: boolean, ttlMs: number, pub?: string, lang?: BadgeLang, note?: { email: boolean; lang: string }) =>
  appUrl(`/api/pages/doc/${await signDocToken(versionId, badges, ttlMs, pub, lang, note)}`);

/**
 * When the image tokens of a document expiring at `docExp` expire: within 24 hours and never after the document,
 * rounded down to a 15-minute boundary so every load in the same window signs the same URLs and the browser reuses
 * the images it has. (An hour boundary would outlive the studio preview's one-hour document token.) A document that
 * expires before the boundary is later than now keeps its own expiry.
 */
export function imageTokenExp(docExp: number, now: number): number {
  const cap = Math.min(docExp, now + MAX_IMAGE_TTL);
  const rounded = Math.floor(cap / IMAGE_EXP_STEP) * IMAGE_EXP_STEP;
  return rounded > now ? rounded : cap;
}

export type OwnedImage = { id: string; source: "upload" | "ai" };

/**
 * The HTML the doc route serves. Image ids come from model output, so only `owned` ids (images stored for this page's
 * deck) get a signed src, and only those stored as drawn by the image model get a badge.
 */
export async function servedPage(html: string, owned: readonly OwnedImage[], o: { badges: boolean; lang?: BadgeLang; exp: number; pub?: string; now?: number; privacyNote?: string }): Promise<string> {
  const exp = imageTokenExp(o.exp, o.now ?? Date.now());
  const images = new Map(await Promise.all(owned.map(async (img) =>
    [img.id, { url: appUrl(`/api/pages/img/${await signImageToken(img.id, exp, o.pub)}`), ai: img.source === "ai" }] as const)));
  return pageDocument(html, (id) => images.get(id) ?? null, { badges: o.badges, lang: o.lang, privacyNote: o.privacyNote });
}

type PublicationState = { revokedAt: Date | null; expiresAt: Date | null; versionId: string };

/** Whether a reader of this publication may still see `versionId`: the link is live (as /p judges it) and still serves that version. */
export const servesVersion = (pub: PublicationState | null, versionId: string, now = new Date()) =>
  !!pub && closedReason(pub, now) === null && pub.versionId === versionId;

export type DocLoader = {
  /** A free page's version (null for other kinds or unknown ids). */
  version(versionId: string): Promise<{ html: string; deckId: string } | null>;
  publication(id: string): Promise<PublicationState | null>;
  /** Which of `ids` are images stored for `deckId`, with how each was made. */
  ownedImages(deckId: string, ids: string[]): Promise<OwnedImage[]>;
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
    const html = claim.pub ? stripComments(v.html) : v.html;
    const ids = allImageIds(html);
    const owned = ids.length ? await load.ownedImages(v.deckId, ids) : [];
    const privacyNote = claim.pub
      ? pagePrivacyNote({ lang: claim.note?.lang ?? htmlLang(html) ?? "zh", email: Boolean(claim.note?.email), questions: parseQuestions(html).length > 0, keeps: keepsInBrowser(html) })
      : undefined;
    const served = await servedPage(html, owned, { badges: claim.badges, lang: claim.lang, exp: claim.exp, pub: claim.pub, now, privacyNote });
    // the studio works on the stored page; a reader's copy carries nothing that is only for making it
    return page(claim.pub ? withoutImageNotes(served) : served);
  } catch (e) {
    logFailure("page doc", e);
    return page("Error", 500);
  }
}
