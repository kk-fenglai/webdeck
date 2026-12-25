// Temporary: made-up people for the walk of fix/signup-proof. `tag` tells one part's from another's.
import { eq } from "drizzle-orm";
import { hashEmailToken } from "../../apps/web/lib/account";
import { hashToken } from "../../apps/web/lib/api-tokens";
import { db } from "../../apps/web/lib/db/index";
import { apiTokens, invites, members, orgs, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";

export const PASSWORD = "walk-only-1234";
/** Ann, Dee and Fay registered with a password and an address that nobody confirmed. Bo has no password. Cai's address is confirmed, and so is Eve's, who is changing it. */
const NAMES = { ann: "Ann Lin", bo: "Bo He", cai: "Cai Wu", dee: "Dee Sun", eve: "Eve Tan", fay: "Fay Hu" };
export type Who = keyof typeof NAMES;

export async function company(tag: string, lang: Lang) {
  const id = (what: string) => `${tag}-${what}`, email = (who: string) => `${who}-${tag}@example.com`, hash = await hashUserPassword(PASSWORD);
  const day = new Date(Date.now() + 86_400_000);
  await db.insert(users).values(Object.entries(NAMES).map(([who, name]) => ({
    id: id(who), email: email(who), name, lang, passwordHash: who === "bo" ? null : hash, emailVerified: who === "cai" || who === "eve" ? new Date(1) : null,
    ...(who === "eve" ? { pendingEmail: email("eve2"), pendingEmailHash: hashEmailToken(id("move")), pendingEmailExpires: day } : {}),
  })));
  await db.insert(orgs).values({ id: id("org"), slug: id("org"), name: `Kaiyue ${tag}`, brand: { companyName: `Kaiyue ${tag}` } });
  await db.insert(members).values(Object.keys(NAMES).filter((who) => who !== "dee").map((who) => ({ orgId: id("org"), userId: id(who), role: "admin" as const })));
  await db.insert(apiTokens).values(["ann", "cai"].map((who) => ({ userId: id(who), orgId: id("org"), name: "laptop", prefix: "wd", hash: hashToken(`wd_${id(who)}`) })));
  await db.insert(invites).values({ orgId: id("org"), email: email("dee"), token: id("invite"), expiresAt: day });
  return {
    email, invitation: `/onboarding?invite=${id("invite")}`, move: `/api/account/confirm-email?token=${id("move")}`, bearer: (who: Who) => `Bearer wd_${id(who)}`,
    user: async (who: Who) => (await db.select().from(users).where(eq(users.id, id(who))))[0],
  };
}
