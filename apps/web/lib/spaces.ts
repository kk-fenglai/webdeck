// Which spaces (orgs) a user belongs to, and what they may reach through each. A space id from a cookie, a form or an
// address only ever selects among these memberships; it never grants anything.
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, knowledgeFiles, members, orgs } from "@/lib/db/schema";

export type Membership = {
  user: { id: string; email: string; name: string | null };
  org: typeof orgs.$inferSelect;
  member: typeof members.$inferSelect;
};
export type SpaceUser = Membership["user"];
export type Project = Membership & { deck: typeof decks.$inferSelect };

/** Cookie with the space last chosen, and by whom: the next person to sign in on this browser does not inherit it. */
export const SPACE_COOKIE = "webdeck_space";
export const spaceCookie = (userId: string, orgId: string) => `${userId}.${orgId}`;

export const isPersonal = (m: Membership) => m.org.settings.personalOf === m.user.id;

/** Company before personal space, then the one joined last, then by id: the first is shown until the user chooses. */
function inOrder(a: Membership, b: Membership): number {
  return Number(isPersonal(a)) - Number(isPersonal(b))
    || b.member.createdAt.getTime() - a.member.createdAt.getTime()
    || (a.org.id < b.org.id ? -1 : 1);
}

/** Every space the user belongs to, in a fixed order. */
export async function membershipsOf(user: SpaceUser): Promise<Membership[]> {
  const rows = await db.select({ member: members, org: orgs }).from(members).innerJoin(orgs, eq(orgs.id, members.orgId)).where(eq(members.userId, user.id));
  return rows.map((r) => ({ user, ...r })).sort(inOrder);
}

/** The space the cookie names when it is this user's choice and they still belong to it, else the first. */
export function pickSpace(spaces: Membership[], cookie: string | undefined): Membership | null {
  return spaces.find((m) => cookie === spaceCookie(m.user.id, m.org.id)) ?? spaces[0] ?? null;
}

/** The user's membership in one space, or null when they do not belong to it. */
export async function membershipIn(user: SpaceUser, orgId: unknown): Promise<Membership | null> {
  if (typeof orgId !== "string") return null;
  const [row] = await db.select({ member: members, org: orgs }).from(members).innerJoin(orgs, eq(orgs.id, members.orgId))
    .where(and(eq(members.userId, user.id), eq(members.orgId, orgId))).limit(1);
  return row ? { user, ...row } : null;
}

/**
 * A project with the user's membership in the space it belongs to, or null when they do not belong to it. What they
 * may do with it is still up to lib/slides/permissions.
 */
export async function projectOf(user: SpaceUser, deckId: string): Promise<Project | null> {
  const [row] = await db.select({ deck: decks, member: members, org: orgs }).from(decks)
    .innerJoin(orgs, eq(orgs.id, decks.orgId))
    .innerJoin(members, and(eq(members.orgId, decks.orgId), eq(members.userId, user.id)))
    .where(eq(decks.id, deckId)).limit(1);
  return row ? { user, ...row } : null;
}

/** A stored file of any space the user belongs to, or null. */
export async function fileOf(user: SpaceUser, fileId: string): Promise<typeof knowledgeFiles.$inferSelect | null> {
  const [row] = await db.select({ file: knowledgeFiles }).from(knowledgeFiles)
    .innerJoin(members, and(eq(members.orgId, knowledgeFiles.orgId), eq(members.userId, user.id)))
    .where(eq(knowledgeFiles.id, fileId)).limit(1);
  return row?.file ?? null;
}
