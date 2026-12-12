import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiTokens, members, orgs, users } from "@/lib/db/schema";
import { bearerToken, hashToken } from "@/lib/api-tokens";
import type { Membership } from "@/lib/tenant";

/** A token's use is written down at most this often, so a burst of calls is one write. */
const USED_EVERY_MS = 60_000;

/**
 * Who a request's access token speaks for: the member it was made by, in the org it was made in. Null when there is
 * no token, it was revoked, or its owner is no longer a member of that org.
 */
export async function membershipForToken(authorization: string | null): Promise<(Membership & { tokenId: string }) | null> {
  const token = bearerToken(authorization);
  if (!token) return null;
  const [row] = await db.select({ token: apiTokens, user: users, member: members, org: orgs }).from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .innerJoin(members, and(eq(members.userId, apiTokens.userId), eq(members.orgId, apiTokens.orgId)))
    .innerJoin(orgs, eq(orgs.id, apiTokens.orgId))
    .where(and(eq(apiTokens.hash, hashToken(token)), isNull(apiTokens.revokedAt))).limit(1);
  if (!row) return null;
  const now = new Date();
  if (!row.token.lastUsedAt || now.getTime() - row.token.lastUsedAt.getTime() > USED_EVERY_MS) {
    await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.token.id));
  }
  return { user: { id: row.user.id, email: row.user.email!, name: row.user.name }, org: row.org, member: row.member, tokenId: row.token.id };
}
