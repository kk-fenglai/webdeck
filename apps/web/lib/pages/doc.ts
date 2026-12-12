import { appUrl } from "@/lib/urls";
import { pageDocument } from "./frame";
import { signDocToken, signImageToken } from "./image-url";

const MAX_IMAGE_TTL = 24 * 60 * 60_000;

/** Absolute URL of one page version's document on the app origin, the only origin the page CSP lets it load images from. */
export const pageDocUrl = async (versionId: string, badges: boolean, ttlMs: number) =>
  appUrl(`/api/pages/doc/${await signDocToken(versionId, badges, ttlMs)}`);

/**
 * The HTML the doc route serves. Image ids come from model output, so only `owned` ids (images stored for this page's
 * deck) get a signed src; their tokens expire with the document token, and within 24 hours.
 */
export async function servedPage(html: string, owned: ReadonlySet<string>, o: { badges: boolean; exp: number; now?: number }): Promise<string> {
  const ttl = Math.min(o.exp - (o.now ?? Date.now()), MAX_IMAGE_TTL);
  const urls = new Map(await Promise.all([...owned].map(async (id) => [id, appUrl(`/api/pages/img/${await signImageToken(id, ttl)}`)] as const)));
  return pageDocument(html, (id) => urls.get(id) ?? null, { badges: o.badges });
}
