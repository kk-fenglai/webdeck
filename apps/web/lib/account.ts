// Changing the sign-in email: the new address must prove it can receive mail before it replaces the old one. Pure.
import { createHash, randomBytes } from "node:crypto";

export const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60 * 1000;

export const normalizeEmail = (s: string) => s.trim().toLowerCase();
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

export const hashEmailToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A fresh confirmation link token. `token` goes into the email only; `hash` is stored. */
export function newEmailChange(now: Date): { token: string; hash: string; expiresAt: Date } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashEmailToken(token), expiresAt: new Date(now.getTime() + EMAIL_CHANGE_TTL_MS) };
}

export type PendingEmail = { pendingEmail: string | null; pendingEmailExpires: Date | null };

/** Whether the change found by its token hash can still be applied. Once applied, only the hash is left. */
export function checkEmailChange(row: PendingEmail | undefined, now: Date): "ok" | "changed" | "expired" | "invalid" {
  if (!row) return "invalid";
  if (!row.pendingEmail || !row.pendingEmailExpires) return "changed";
  return row.pendingEmailExpires.getTime() > now.getTime() ? "ok" : "expired";
}
