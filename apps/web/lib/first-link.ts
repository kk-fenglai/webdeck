// The first sign-in link opened for an account whose password, or Google or Microsoft, was set before anybody showed that the mailbox is theirs. That
// way in may be a stranger's, who registered with this address. The link then signs nobody in: it asks for a new password (first-link-page.ts).
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { replacePassword, setByAnyone } from "@/lib/account-password";
import { activeUser } from "@/lib/account-status";
import { db, withTransaction } from "@/lib/db";
import { users, verificationTokens } from "@/lib/db/schema";
import { boundTo } from "@/lib/oauth/accounts";
import { hashUserPassword } from "@/lib/password";

export type SignInLink = { email: string; token: string };

const unproven = (email: string) => and(eq(users.email, email), setByAnyone, activeUser);
/** Whether a sign-in link to this address has to wait for a new password. Never without a way in of its own, and never again once one was set here. */
export const needsNewPassword = async (email: string) => (await db.select({ id: users.id }).from(users).where(unproven(email)).limit(1)).length > 0;
/** What saving that password takes off the account with this address. */
export async function boundAt(email: string) {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  return u ? boundTo(u.id) : [];
}

/** This link, while it can be used. Auth.js keeps the digest of its token and the site's secret. */
const live = ({ email, token }: SignInLink) => and(
  eq(verificationTokens.identifier, email), gt(verificationTokens.expires, new Date()),
  eq(verificationTokens.token, createHash("sha256").update(`${token}${process.env.AUTH_SECRET ?? ""}`).digest("hex")),
);
export const canBeUsed = async (link: SignInLink) => (await db.select({ email: verificationTokens.identifier }).from(verificationTokens).where(live(link)).limit(1)).length > 0;

/**
 * Uses the link up and gives the account to whoever holds it. False, with nothing changed, when the link or the account is no longer waiting for that.
 */
export async function handOver(link: SignInLink, password: string): Promise<boolean> {
  const passwordHash = await hashUserPassword(password);
  return withTransaction(async (tx) => {
    const [u] = await tx.select({ id: users.id }).from(users).where(unproven(link.email)).for("update");
    if (!u || !(await tx.delete(verificationTokens).where(live(link)).returning()).length) return false;
    await replacePassword(tx, u.id, passwordHash, { mailbox: true, tokens: true, providers: true });
    return true;
  });
}
