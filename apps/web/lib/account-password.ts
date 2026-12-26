// The one place that replaces the password of an account. Whoever calls it has seen the current password, or a link that only
// the account's mailbox gets, and holds the account's row; password-signout.test.ts keeps the list of callers.
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { apiTokens, users } from "@/lib/db/schema";

/**
 * Sets the password, and ends every sign-in made before and a change of address that waits. `mailbox`: a link showed that the mailbox
 * is theirs, which confirms the address too. `tokens`: the access tokens are revoked, in every space.
 */
export async function replacePassword(tx: Tx, userId: string, passwordHash: string, { mailbox = false, tokens = false }: { mailbox?: boolean; tokens?: boolean }): Promise<void> {
  await tx.update(users).set({
    passwordHash, sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1`,
    pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null,
    ...(mailbox ? { emailVerified: new Date() } : {}),
  }).where(eq(users.id, userId));
  if (tokens) await tx.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
}
