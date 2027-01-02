// Getting a user into an org: their company's, their own personal one, or a colleague's by invite. And out of one.
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { withTransaction, type Db, type Tx } from "@/lib/db";
import { apiTokens, deckPermissions, decks, departmentMembers, departments, invites, knowledgeFiles, members, notifyChannels, orgs, productCards, users } from "@/lib/db/schema";
import { UNNAMED_SPACE } from "@/lib/author";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import { normalizeEmail } from "@/lib/account";
import { orgSlugFrom } from "@/lib/ids";
import { findInvite } from "@/lib/invites";
import type { Lang } from "@/lib/i18n/core";
import { markUsed } from "@/lib/unused-account";

/** What a new org is: a company with a name, or one person who works without a company. */
export type NewWorkspace = { kind: "company"; name: string; publicName: string } | { kind: "personal"; lang: Lang };

/**
 * The name of a personal space. Its readers see it where a company's name would be (link previews, the password page).
 * Without the person's name it is the one that stands for none, never the email, and readers do not get it (senderOf).
 */
export function personalSpaceName(userName: string | null, lang: Lang): string {
  return userName?.trim() || UNNAMED_SPACE[lang];
}

/** Everything that puts a user into an org, or takes them out, runs under the user's row lock, so repeated clicks take turns. Undefined once the account is gone (lib/unused-account.ts). */
async function lockUser(tx: Tx, userId: string): Promise<{ id: string; email: string | null; name: string | null; suspendedAt: Date | null } | undefined> {
  const [u] = await tx.select({ id: users.id, email: users.email, name: users.name, suspendedAt: users.suspendedAt }).from(users).where(eq(users.id, userId)).for("update");
  return u;
}

/** Makes the user the admin of a new org. Someone who already belongs to one keeps it, so a second click adds nothing. False when the account is gone or suspended. */
export async function createWorkspace(userId: string, myName: string, space: NewWorkspace): Promise<boolean> {
  return withTransaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || user.suspendedAt !== null) return false;
    const [already] = await tx.select({ id: members.id }).from(members).where(eq(members.userId, userId)).limit(1);
    if (already) return true;
    const personal = space.kind === "personal";
    const name = personal ? personalSpaceName(myName || user.name, space.lang) : space.name;
    const [org] = await tx.insert(orgs).values({
      name, slug: orgSlugFrom(name),
      brand: { ...DEFAULT_BRAND, ...(personal ? {} : { companyName: space.publicName || space.name }) },
      settings: { repeatNotifyMinutes: 60, defaultTheme: "vault", ...(personal ? { personalOf: userId } : {}) },
    }).returning({ id: orgs.id });
    await tx.insert(members).values({ orgId: org.id, userId, role: "admin" });
    await markUsed(tx, userId);
    if (myName) await tx.update(users).set({ name: myName }).where(eq(users.id, userId));
    return true;
  });
}

/** Joins the org of an invite and returns its id, also for someone who is in it already, whose invite stays as it is. Null when they cannot use it or are suspended. */
export async function acceptInvite(userId: string, token: string, myName: string): Promise<string | null> {
  return withTransaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user || user.suspendedAt !== null) return null;
    const found = await findInvite(tx, token, user, true);
    if (found.state === "member") return found.org.id;
    if (found.state !== "ok") return null;
    const { inv } = found;
    await clearLeftovers(tx, inv.orgId, userId);
    await tx.insert(members).values({ orgId: inv.orgId, userId, role: inv.role }).onConflictDoNothing();
    await markUsed(tx, userId);
    await tx.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, inv.id));
    if (myName) {
      await tx.update(users).set({ name: myName }).where(eq(users.id, userId));
      await renamePersonalSpace(tx, userId, myName);
    }
    await leaveUnusedPersonalSpace(tx, userId, inv.orgId);
    return inv.orgId;
  });
}

/**
 * A personal space nobody has worked in is only an empty choice next to the team just joined, so the user leaves it. A
 * space with anything in it, or anyone else, stays, and the user switches between the two.
 */
async function leaveUnusedPersonalSpace(tx: Tx, userId: string, joinedOrgId: string) {
  const [own] = await tx.select({ id: orgs.id }).from(members).innerJoin(orgs, eq(orgs.id, members.orgId))
    .where(and(eq(members.userId, userId), ne(orgs.id, joinedOrgId), sql`${orgs.settings}->>'personalOf' = ${userId}`)).limit(1);
  if (!own) return;
  const used = [
    await tx.select({ id: decks.id }).from(decks).where(eq(decks.orgId, own.id)).limit(1),
    await tx.select({ id: knowledgeFiles.id }).from(knowledgeFiles).where(eq(knowledgeFiles.orgId, own.id)).limit(1),
    await tx.select({ id: productCards.id }).from(productCards).where(eq(productCards.orgId, own.id)).limit(1),
    await tx.select({ id: members.id }).from(members).where(and(eq(members.orgId, own.id), ne(members.userId, userId))).limit(1),
  ].some((rows) => rows.length > 0);
  if (!used) await tx.delete(members).where(and(eq(members.orgId, own.id), eq(members.userId, userId)));
}

/**
 * Takes a member out of an org, with all they had there as that member and the open invites to their address. Their
 * projects stay theirs, and so does the rest in other orgs.
 */
export async function leaveOrg(orgId: string, memberId: string): Promise<void> {
  await withTransaction(async (tx) => {
    const here = and(eq(members.id, memberId), eq(members.orgId, orgId));
    const [member] = await tx.select({ userId: members.userId }).from(members).where(here);
    if (!member) return;
    const user = await lockUser(tx, member.userId);
    if (!user) return;
    const [gone] = await tx.delete(members).where(here).returning({ id: members.id });
    if (!gone) return;
    await clearLeftovers(tx, orgId, user.id);
    await tx.delete(invites).where(and(eq(invites.orgId, orgId), isNull(invites.acceptedAt), sql`lower(trim(${invites.email})) = ${normalizeEmail(user.email ?? "")}`));
  });
}

/**
 * What someone has in an org beside their membership: access tokens, departments, grants and own alerts. Cleared when they
 * leave, and again before they come back, for what was made at the moment they left.
 */
async function clearLeftovers(tx: Tx, orgId: string, userId: string): Promise<void> {
  await tx.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.orgId, orgId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  await tx.delete(departmentMembers).where(and(eq(departmentMembers.userId, userId),
    inArray(departmentMembers.departmentId, tx.select({ id: departments.id }).from(departments).where(eq(departments.orgId, orgId)))));
  await tx.delete(deckPermissions).where(and(eq(deckPermissions.principalKind, "user"), eq(deckPermissions.principalId, userId),
    inArray(deckPermissions.deckId, tx.select({ id: decks.id }).from(decks).where(eq(decks.orgId, orgId)))));
  await tx.delete(notifyChannels).where(and(eq(notifyChannels.orgId, orgId), eq(notifyChannels.userId, userId)));
}

/** A personal space is signed with its person's name, so it follows a change of that name made in any space. */
export async function renamePersonalSpace(on: Db | Tx, userId: string, name: string): Promise<void> {
  await on.update(orgs).set({ name }).where(and(
    sql`${orgs.settings}->>'personalOf' = ${userId}`,
    inArray(orgs.id, on.select({ id: members.orgId }).from(members).where(eq(members.userId, userId))),
  ));
}
