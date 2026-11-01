// Password hashing for share-link passwords (not user accounts). Web Crypto only, so it runs in Node and Edge.
const enc = new TextEncoder();

function toHex(buf: ArrayBuffer) { return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join(""); }

export async function hashPassword(password: string, salt?: string) {
  salt = salt ?? toHex(crypto.getRandomValues(new Uint8Array(8)).buffer);
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(salt), iterations: 50_000, hash: "SHA-256" }, key, 256);
  return `${salt}$${toHex(bits)}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [salt] = stored.split("$");
  return (await hashPassword(password, salt)) === stored;
}

/** Stable, non-reversible token proving a password/email gate was passed for a slug. */
export async function gateToken(slug: string, secret: string) {
  const bits = await crypto.subtle.digest("SHA-256", enc.encode(`${slug}:${secret}:${process.env.AUTH_SECRET ?? ""}`));
  return toHex(bits).slice(0, 32);
}
