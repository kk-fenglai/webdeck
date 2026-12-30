// The one place that replaces the password of an account. Whoever calls it has seen the current password, or a link that only
// the account's mailbox gets, and holds the account's row; password-signout.test.ts keeps the list of callers.
import { and, eq, exists, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/lib/db";
import { accounts, apiTokens, users } from "@/lib/db/schema";

/** Whether an account's ways in, a password or Google or Microsoft, were set before anybody showed that the mailbox is theirs. They may be a stranger's. */
export const setByAnyone = and(isNull(users.emailVerified), or(isNotNull(users.passwordHash), exists(db.select({ userId: accounts.userId }).from(accounts).where(eq(accounts.userId, users.id)))));

/**
 * Sets the password, and ends every sign-in made before and a change of address that waits. `mailbox`: a link showed that the mailbox
 * is theirs, which confirms the address too. `tokens`: the access tokens are revoked, in every space. `providers`: Google and Microsoft no longer lead in.
 */
export async function replacePassword(tx: Tx, userId: string, passwordHash: string, { mailbox = false, tokens = false, providers = false }: { mailbox?: boolean; tokens?: boolean; providers?: boolean }): Promise<void> {
  await tx.update(users).set({
    passwordHash, sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1`,
    pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null,
    ...(mailbox ? { emailVerified: new Date() } : {}),
  }).where(eq(users.id, userId));
  if (tokens) await tx.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  if (providers) await tx.delete(accounts).where(eq(accounts.userId, userId));
}

/** Takes a provider off the account, and ends every sign-in made before: some may have been made with it. */
export async function unbind(tx: Tx, userId: string, authJs: string): Promise<void> {
  await tx.delete(accounts).where(and(eq(accounts.userId, userId), eq(accounts.provider, authJs)));
  await tx.update(users).set({ sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1` }).where(eq(users.id, userId));
}
