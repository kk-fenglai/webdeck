// Signed tokens for what a page loads or sends without a session. The sandboxed page loads its document and images from an opaque origin without cookies, so the
// token alone grants one image, or one page version, until it expires. Same HMAC scheme as the upload ticket in
// lib/upload-ticket.ts. The purpose is part of the signed claim, so an image token never opens a document and vice versa.
import { isBadgeLang, type BadgeLang } from "./frame";

/** `pub`: the publication a reader token was issued for; studio preview tokens have none. */
type ImageClaim = { p: "img"; id: string; exp: number; pub?: string };
/** `pub`: as in ImageClaim. `lang`: the badge label of a preview token. `edit`: the preview of somebody who may change its words. */
type DocClaim = { p: "doc"; v: string; b: boolean; exp: number; lang?: BadgeLang } & ({ pub?: string; edit?: undefined } | { pub?: undefined; edit?: true });
/** One opening of a public link, given to the page around the content. `sid`: the visit it is recorded as. */
type VisitClaim = { p: "visit"; pub: string; sid: string; exp: number };
type Claim = ImageClaim | DocClaim | VisitClaim;

const enc = new TextEncoder();
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

const hmacKey = () => crypto.subtle.importKey("raw", enc.encode(process.env.AUTH_SECRET ?? ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** A URL-safe token: `[A-Za-z0-9_-]` and one `.`. */
async function sign(claim: Claim): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(claim)));
  return `${body}.${b64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(body))))}`;
}

/** The claim when the token is well formed, untampered, of this purpose and unexpired; otherwise null. */
async function verify<P extends Claim["p"]>(token: string, purpose: P, now: number): Promise<Extract<Claim, { p: P }> | null> {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const mac = Buffer.from(sig, "base64url");
  // The decoder ignores stray characters and trailing bits, so only the canonical spelling of the signature counts.
  if (b64url(mac) !== sig) return null;
  // subtle.verify compares in constant time.
  if (!(await crypto.subtle.verify("HMAC", await hmacKey(), mac, enc.encode(body)))) return null;
  let claim: Record<string, unknown>;
  try { claim = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
  if (claim?.p !== purpose || typeof claim.exp !== "number" || claim.exp <= now) return null;
  return claim as Extract<Claim, { p: P }>;
}

/** Token for `/api/pages/img/<token>`, valid until `exp` (ms). The same image, `exp` and `pub` always give the same token. */
export const signImageToken = (imageId: string, exp: number, pub?: string) => sign({ p: "img", id: imageId, exp, ...(pub ? { pub } : {}) });

/** The image the token grants, when the grant ends and the publication it depends on, or null. */
export async function verifyImageToken(token: string, now = Date.now()): Promise<{ id: string; exp: number; pub?: string } | null> {
  const claim = await verify(token, "img", now);
  if (!claim || typeof claim.id !== "string" || (claim.pub !== undefined && typeof claim.pub !== "string")) return null;
  return { id: claim.id, exp: claim.exp, ...(claim.pub ? { pub: claim.pub } : {}) };
}

/** Token for `/api/pages/doc/<token>`: one page version, with or without AI badges, for a reader of `pub` or (without it) the studio. */
export const signDocToken = (versionId: string, badges: boolean, ttlMs: number, pub?: string, lang?: BadgeLang) =>
  sign({ p: "doc", v: versionId, b: badges, exp: Date.now() + ttlMs, ...(pub ? { pub } : {}), ...(lang ? { lang } : {}) });

/** As signDocToken for the studio, for somebody who may edit: the page then carries what editing its words takes. */
export const signEditToken = (versionId: string, badges: boolean, ttlMs: number, lang?: BadgeLang) =>
  sign({ p: "doc", v: versionId, b: badges, exp: Date.now() + ttlMs, edit: true, ...(lang ? { lang } : {}) });

export type DocGrant = { versionId: string; badges: boolean; exp: number; pub?: string; lang?: BadgeLang; edit?: true };

/** The page version the token grants, or null. */
export async function verifyDocToken(token: string, now = Date.now()): Promise<DocGrant | null> {
  const claim = await verify(token, "doc", now);
  if (!claim || typeof claim.v !== "string" || typeof claim.b !== "boolean" || (claim.pub !== undefined && typeof claim.pub !== "string") || (claim.lang !== undefined && !isBadgeLang(claim.lang))) return null;
  return { versionId: claim.v, badges: claim.b, exp: claim.exp, ...(claim.pub ? { pub: claim.pub } : {}), ...(claim.lang ? { lang: claim.lang } : {}), ...(claim.edit === true && !claim.pub ? { edit: true } : {}) };
}

/** The pass a public page records its visit with. Each one names a new visit, so opening the page once is at most one visit. */
export const signVisitToken = (pub: string, exp: number) => sign({ p: "visit", pub, sid: crypto.randomUUID(), exp });

/** The visit the pass is for and the publication that was opened, or null. */
export async function verifyVisitToken(token: string, now = Date.now()): Promise<{ pub: string; sid: string } | null> {
  const claim = await verify(token, "visit", now);
  return claim && typeof claim.pub === "string" && typeof claim.sid === "string" ? { pub: claim.pub, sid: claim.sid } : null;
}
