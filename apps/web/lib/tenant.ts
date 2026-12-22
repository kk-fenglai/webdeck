import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq, and } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { members, orgs, users } from "@/lib/db/schema";
import { loginUrl, PATH_HEADER } from "@/lib/next-path";

export type Membership = {
  user: { id: string; email: string; name: string | null };
  org: typeof orgs.$inferSelect;
  member: typeof members.$inferSelect;
};

/** Current signed-in user or null. */
export const currentUser = cache(async () => {
  const session = await auth();
  if (!session?.user?.id) return null;
  const [u] = await db.select().from(users).where(eq(users.id, session.user.id)).limit(1);
  return u ?? null;
});

/** User + first org membership (v1: one org per user). */
export const currentMembership = cache(async (): Promise<Membership | null> => {
  const u = await currentUser();
  if (!u) return null;
  const rows = await db.select({ member: members, org: orgs }).from(members).innerJoin(orgs, eq(orgs.id, members.orgId)).where(eq(members.userId, u.id)).limit(1);
  if (!rows.length) return null;
  return { user: { id: u.id, email: u.email!, name: u.name }, org: rows[0].org, member: rows[0].member };
});

/** Redirects to /login (and back here afterwards) or /onboarding as needed; returns the membership otherwise. */
export async function requireMembership(): Promise<Membership> {
  const u = await currentUser();
  if (!u) redirect(loginUrl((await headers()).get(PATH_HEADER)));
  const m = await currentMembership();
  if (!m) redirect("/onboarding");
  return m;
}

export async function requireAdmin(): Promise<Membership> {
  const m = await requireMembership();
  if (m.member.role !== "admin") redirect("/dashboard?error=admin");
  return m;
}

/** True when the given user belongs to the org (used by the reader to suppress owner tracking). */
export async function isMemberOf(userId: string, orgId: string) {
  const [m] = await db.select({ id: members.id }).from(members).where(and(eq(members.userId, userId), eq(members.orgId, orgId))).limit(1);
  return !!m;
}
