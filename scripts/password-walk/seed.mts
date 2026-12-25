// Temporary: made-up people and links for the walk of fix/password-tries. `tag` tells one part's from another's.
import { eq, sql } from "drizzle-orm";
import { hashPassword, keyedHash } from "../../apps/web/lib/crypto";
import { db } from "../../apps/web/lib/db/index";
import { decks, members, orgs, publications, rateLimits, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";
import { createPageVersion } from "../../apps/web/lib/publish";

export const PASSWORD = "walk-only-1234";
const NAMES = { ann: "Ann Lin", bo: "Bo He", cai: "Cai Wu", dee: "Dee Sun", eve: "Eve Tan" };
export type Who = keyof typeof NAMES;

export async function company(tag: string, lang: Lang) {
  const id = (what: string) => `${tag}-${what}`, email = (who: string) => `${who}-${tag}@example.com`, passwordHash = await hashUserPassword(PASSWORD);
  await db.insert(users).values(Object.entries(NAMES).map(([who, name]) => ({ id: id(who), email: email(who), name, lang, passwordHash })));
  await db.insert(orgs).values({ id: id("org"), slug: id("org"), name: `Kaiyue ${tag}`, brand: { companyName: `Kaiyue ${tag}` } });
  await db.insert(members).values(Object.keys(NAMES).map((who) => ({ orgId: id("org"), userId: id(who), role: "admin" as const })));
  for (const slug of [id("offer"), id("other")]) {
    const [deck] = await db.insert(decks).values({ id: slug, orgId: id("org"), ownerId: id("ann"), kind: "page", title: slug, lang: "en", markdown: "" }).returning();
    const version = await createPageVersion(deck, "<!DOCTYPE html><html><head><title>x</title></head><body><h1>The offer itself</h1></body></html>", id("ann"), "", null);
    await db.insert(publications).values({ deckId: deck.id, orgId: id("org"), slug, versionId: version.versionId, version: 1, passwordHash: await hashPassword(PASSWORD) });
  }
  return {
    email, slug: id,
    hashOf: async (who: Who) => (await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, id(who))))[0].hash,
    /** Fifteen minutes go by for the tries counted here. How many rows that were. */
    timePasses: async (door: "account" | "link", what: string, from: string) =>
      (await db.update(rateLimits).set({ windowStart: sql`${rateLimits.windowStart} - interval '15 minutes'` }).where(eq(rateLimits.key, await keyedHash(JSON.stringify([door, what, from])))).returning()).length,
  };
}
