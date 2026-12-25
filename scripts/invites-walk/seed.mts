// Temporary: made-up people and invitations for the walk of fix/invites. `tag` tells one part's from another's.
import { and, eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { invites, members, orgs, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";

export const PASSWORD = "walk-only-1234";
/** Ann is the admin and Max a member. Cai and Ivy have an account and no company. */
const NAMES = { ann: "Ann Lin", max: "Max He", cai: "Cai Wu", ivy: "Ivy Sun" };
export type Who = keyof typeof NAMES;

export async function company(tag: string, lang: Lang) {
  const id = (what: string) => `${tag}-${what}`, email = (who: string) => `${who}-${tag}@example.com`, passwordHash = await hashUserPassword(PASSWORD);
  await db.insert(users).values(Object.entries(NAMES).map(([who, name]) => ({ id: id(who), email: email(who), name, lang, passwordHash })));
  const [org] = await db.insert(orgs).values({ id: id("org"), slug: id("org"), name: `Kaiyue ${tag}`, brand: { companyName: `Kaiyue ${tag}` } }).returning();
  await db.insert(members).values([{ orgId: org.id, userId: id("ann"), role: "admin" }, { orgId: org.id, userId: id("max"), role: "rep" }]);
  const days = (n: number) => new Date(Date.now() + n * 86_400_000);
  const tokens = { ivy: id("t-ivy"), late: id("t-late"), earlier: id("t-earlier"), anyone: id("t-anyone") };
  await db.insert(invites).values([
    { orgId: org.id, email: email("ivy"), token: tokens.ivy, expiresAt: days(5) },
    { orgId: org.id, email: email("late"), token: tokens.late, expiresAt: days(-1), createdAt: days(-8) },
    // what the migration makes of one that was open
    ...(["earlier", "anyone"] as const).map((who) => ({ orgId: org.id, email: email(who), token: tokens[who], expiresAt: days(12), anyEmail: true, createdAt: days(-20) })),
  ]);
  return {
    email, org, tokens,
    invitesTo: (to: string) => db.select().from(invites).where(and(eq(invites.orgId, org.id), eq(invites.email, to))),
    isIn: async (who: string) => (await db.select().from(members).innerJoin(users, eq(users.id, members.userId)).where(and(eq(members.orgId, org.id), eq(users.email, who)))).length,
  };
}
