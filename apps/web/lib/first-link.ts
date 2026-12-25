// The first sign-in link opened for an account whose password was set before anybody showed that the mailbox is theirs. That
// password may be a stranger's, who registered with this address. The link then signs nobody in: it asks for a new password (first-link-page.ts).
import { createHash } from "node:crypto";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/lib/db";
import { apiTokens, users, verificationTokens } from "@/lib/db/schema";
import { hashUserPassword } from "@/lib/password";

export type SignInLink = { email: string; token: string };

const unproven = (email: string) => and(eq(users.email, email), isNotNull(users.passwordHash), isNull(users.emailVerified));
/** Whether a sign-in link to this address has to wait for a new password. Never without a password, and never again once one was set here. */
export const needsNewPassword = async (email: string) => (await db.select({ id: users.id }).from(users).where(unproven(email)).limit(1)).length > 0;

/** This link, while it can be used. Auth.js keeps the digest of its token and the site's secret. */
const live = ({ email, token }: SignInLink) => and(
  eq(verificationTokens.identifier, email), gt(verificationTokens.expires, new Date()),
  eq(verificationTokens.token, createHash("sha256").update(`${token}${process.env.AUTH_SECRET ?? ""}`).digest("hex")),
);
export const canBeUsed = async (link: SignInLink) => (await db.select({ email: verificationTokens.identifier }).from(verificationTokens).where(live(link)).limit(1)).length > 0;

/** Gives an account to whoever showed that its mailbox is theirs: the new password, and an end to every sign-in, every connection of Claude and an address change that waits. */
export async function giveTo(tx: Tx, userId: string, passwordHash: string): Promise<void> {
  await tx.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  await tx.update(users).set({
    passwordHash, emailVerified: new Date(), sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1`,
    pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null,
  }).where(eq(users.id, userId));
}

/**
 * Uses the link up and gives the account to whoever holds it. False, with nothing changed, when the link or the account is no longer waiting for that.
 */
export async function handOver(link: SignInLink, password: string): Promise<boolean> {
  const passwordHash = await hashUserPassword(password);
  return withTransaction(async (tx) => {
    const [u] = await tx.select({ id: users.id }).from(users).where(unproven(link.email)).for("update");
    if (!u || !(await tx.delete(verificationTokens).where(live(link)).returning()).length) return false;
    await giveTo(tx, u.id, passwordHash);
    return true;
  });
}
