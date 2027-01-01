import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq, and } from "drizzle-orm";
import { isSuspended } from "@/lib/account-status";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { members, users } from "@/lib/db/schema";
import { loginUrl, PATH_HEADER } from "@/lib/next-path";
import { membershipIn, membershipsOf, pickSpace, projectOf, SPACE_COOKIE, spaceCookie, type Membership, type Project, type SpaceUser } from "@/lib/spaces";
import { errorQuery, msg } from "@/lib/i18n/errors";

export type { Membership, Project };

/** Current signed-in user and this sign-in's unique loginId, or null: also when the password was changed since this device signed in. */
export const currentUserSession = cache(async () => {
  const session = await auth();
  if (!session?.user?.id) return null;
  const [u] = await db.select().from(users).where(eq(users.id, session.user.id)).limit(1);
  if (!u || isSuspended(u) || (u.sessionVersion ?? 0) !== session.sessionVersion) return null;
  return { user: u, loginId: typeof session.loginId === "string" ? session.loginId : "" };
});

/** Current signed-in user, or null: also when the password was changed since this device signed in. The one place that decides it. */
export const currentUser = cache(async () => (await currentUserSession())?.user ?? null);

const spaceUser = (u: typeof users.$inferSelect): SpaceUser => ({ id: u.id, email: u.email!, name: u.name });

/** Every space the signed-in user belongs to. */
export const currentSpaces = cache(async (): Promise<Membership[]> => {
  const u = await currentUser();
  return u ? membershipsOf(spaceUser(u)) : [];
});

/** The user in their current space. For pages about a space; anything about one project goes through currentProject. */
export const currentMembership = cache(async (): Promise<Membership | null> => {
  const spaces = await currentSpaces();
  return pickSpace(spaces, (await cookies()).get(SPACE_COOKIE)?.value);
});

async function requireUser() {
  const u = await currentUser();
  if (!u) redirect(loginUrl((await headers()).get(PATH_HEADER)));
  return u;
}

/** Redirects to /login (and back here afterwards) or /onboarding as needed; returns the membership otherwise. */
export async function requireMembership(): Promise<Membership> {
  await requireUser();
  const m = await currentMembership();
  if (!m) redirect("/onboarding");
  return m;
}

export async function requireAdmin(): Promise<Membership> {
  return adminOnly(await requireMembership());
}

function adminOnly(m: Membership): Membership {
  if (m.member.role !== "admin") redirect("/dashboard?error=admin");
  return m;
}

/** A project of any space the signed-in user belongs to, whichever is current; null when signed out or not theirs. */
export const currentProject = cache(async (deckId: string): Promise<Project | null> => {
  const u = await currentUser();
  return u ? projectOf(spaceUser(u), deckId) : null;
});

/** currentProject for pages and actions: redirects like requireMembership; null means not found. */
export async function requireProject(deckId: string): Promise<Project | null> {
  const p = await currentProject(deckId);
  if (!p) await requireMembership();
  return p;
}

/** The signed-in user in the given space, or null when they do not belong to it. Leaves the current space as it is. */
export async function memberOfSpace(space: unknown): Promise<Membership | null> {
  const u = await currentUser();
  return u ? membershipIn(spaceUser(u), space) : null;
}

/** Makes a space the current one. The cookie only says which to show, and is checked against the memberships on every read. */
export async function enterSpace(userId: string, orgId: string): Promise<void> {
  if ((await currentMembership())?.org.id === orgId) return;
  (await cookies()).set(SPACE_COOKIE, spaceCookie(userId, orgId), { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true });
}

/**
 * For actions on a space: the user in the space their page was showing, which another tab may have switched away from
 * since. That space becomes the current one, so the page that comes back is the one that was acted on.
 */
export async function requireSpace(space: string): Promise<Membership> {
  const u = await requireUser();
  const m = await memberOfSpace(space);
  if (!m) redirect(`/home?${errorQuery(msg("space.left"))}`);
  await enterSpace(u.id, m.org.id);
  return m;
}

export async function requireSpaceAdmin(space: string): Promise<Membership> {
  return adminOnly(await requireSpace(space));
}

/** True when the given user belongs to the org (used by the reader to suppress owner tracking). */
export async function isMemberOf(userId: string, orgId: string) {
  const [m] = await db.select({ id: members.id }).from(members).where(and(eq(members.userId, userId), eq(members.orgId, orgId))).limit(1);
  return !!m;
}
