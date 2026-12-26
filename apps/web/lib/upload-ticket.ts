// Direct uploads: the browser (or a connector client) sends a file straight to storage, then names its key. No file passes
// through a function body, so the host's request size limit (4.5 MB on Vercel) does not cap uploads.
// Pure helpers only (no database), so they are testable on their own.
import { MAX_FILE_BYTES } from "@/lib/extract/text";
import { msg, type Message } from "@/lib/i18n/errors";

export const UPLOAD_TTL_MS = 15 * 60_000;

/** Where an upload is stored: one fresh folder per file under the organization, the file name last. */
export function newKey(orgId: string, name: string) {
  return `${orgId}/${crypto.randomUUID()}/${encodeURIComponent(name)}`;
}

/** The key names one upload of this organization, in the shape newKey makes. */
export function ownsKey(orgId: string, key: string) {
  const parts = key.split("/");
  return parts.length === 3 && parts[0] === orgId && /^[0-9a-f-]{36}$/.test(parts[1]) && parts[2].length > 0;
}

export function nameOfKey(key: string) {
  return decodeURIComponent(key.slice(key.lastIndexOf("/") + 1));
}

export type UploadRequest = { name: string; size: number; type?: string };

/** Why a requested upload is refused, or null. */
export function refuseUpload(r: Partial<UploadRequest>): Message | null {
  if (typeof r.name !== "string" || !r.name.trim() || r.name.length > 255) return msg("upload.name");
  if (typeof r.size !== "number" || !Number.isInteger(r.size) || r.size <= 0) return msg("upload.empty");
  if (r.size > MAX_FILE_BYTES) return msg("upload.tooBig", { n: MAX_FILE_BYTES / 1024 / 1024 });
  return null;
}

/** What a signed PUT to Allpage's own upload route may store (used when no object storage is configured). */
export type PutClaim = { key: string; type: string; size: number; exp: number };

const enc = new TextEncoder();
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

async function mac(body: string, secret: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(body))));
}

export async function signPut(claim: PutClaim, secret: string) {
  const body = b64url(enc.encode(JSON.stringify(claim)));
  return `${body}.${await mac(body, secret)}`;
}

export async function verifyPut(token: string, secret: string, now = Date.now()): Promise<PutClaim | null> {
  const [body, sig] = token.split(".");
  if (!body || !sig || sig !== (await mac(body, secret))) return null;
  const claim = JSON.parse(Buffer.from(body, "base64url").toString()) as PutClaim;
  return claim.exp > now ? claim : null;
}
