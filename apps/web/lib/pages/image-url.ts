// Signed image tokens: the sandboxed page fetches its images from an opaque origin without cookies, so the token alone
// grants one image until it expires. Same HMAC scheme as the upload ticket in lib/upload-ticket.ts.
type ImageClaim = { id: string; exp: number };

const enc = new TextEncoder();
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

const hmacKey = () => crypto.subtle.importKey("raw", enc.encode(process.env.AUTH_SECRET ?? ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** A URL-safe token (`[A-Za-z0-9_-]` and one `.`) for `/api/pages/img/<token>`. */
export async function signImageToken(imageId: string, ttlMs: number): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ id: imageId, exp: Date.now() + ttlMs } satisfies ImageClaim)));
  return `${body}.${b64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(body))))}`;
}

/** The image id the token grants, or null when it is malformed, tampered with or expired. */
export async function verifyImageToken(token: string, now = Date.now()): Promise<string | null> {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const mac = Buffer.from(sig, "base64url");
  // The decoder ignores stray characters and trailing bits, so only the canonical spelling of the signature counts.
  if (b64url(mac) !== sig) return null;
  // subtle.verify compares in constant time.
  if (!(await crypto.subtle.verify("HMAC", await hmacKey(), mac, enc.encode(body)))) return null;
  let claim: Partial<ImageClaim>;
  try { claim = JSON.parse(Buffer.from(body, "base64url").toString()); } catch { return null; }
  return typeof claim?.id === "string" && typeof claim.exp === "number" && claim.exp > now ? claim.id : null;
}
