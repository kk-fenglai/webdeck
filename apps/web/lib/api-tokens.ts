// Access tokens for the Claude connector: making one and recognising one. Pure; the table is `apiTokens`.
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_PREFIX = "wd_";
/** How much of a token is kept in the clear to tell tokens apart in a list. */
const SHOWN = 10;
export const MAX_TOKENS = 10;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A fresh token. `token` is shown to its owner once and never stored; `hash` and `prefix` are. */
export function newToken(): { token: string; hash: string; prefix: string } {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token), prefix: token.slice(0, SHOWN) };
}

/** The token in an `Authorization: Bearer …` header, or null when the header is not one of ours. */
export function bearerToken(header: string | null): string | null {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  return token?.startsWith(TOKEN_PREFIX) ? token : null;
}
