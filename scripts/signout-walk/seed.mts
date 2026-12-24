// Temporary: made-up people for the walk of fix/password-signout. `tag` tells one part's from another's.
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { apiTokens, deckMessages, decks, invites, knowledgeFiles, members, orgs, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { hashUserPassword } from "../../apps/web/lib/password";
import { createPageVersion } from "../../apps/web/lib/publish";

export const PASSWORD = "walk-only-1234";
/** Noa has no password yet. */
export const NAMES = { ann: "Ann Lin", ola: "Ola Berg", eva: "Eva Sun", tom: "Tom Wu", noa: "Noa Chen", kim: "Kim Ma", max: "Max He" };
export type Who = keyof typeof NAMES;

export async function company(tag: string, lang: Lang) {
  const id = (what: string) => `${tag}-${what}`, email = (who: string) => `${id(who)}@example.com`, passwordHash = await hashUserPassword(PASSWORD);
  await db.insert(users).values(Object.entries(NAMES).map(([who, name]) => ({ id: id(who), email: email(who), name, lang, passwordHash: who === "noa" ? null : passwordHash })));
  const [org] = await db.insert(orgs).values({ id: id("org"), slug: id("org"), name: `Kaiyue ${tag}`, brand: { companyName: `Kaiyue ${tag}` } }).returning();
  await db.insert(members).values(Object.keys(NAMES).map((who) => ({ orgId: org.id, userId: id(who), role: "admin" as const })));
  const project = async (who: Who, kind: "slides" | "page") => {
    const [deck] = await db.insert(decks).values({ id: id(`${who}-${kind}`), orgId: org.id, ownerId: id(who), kind, title: `Offer ${kind}`, lang, markdown: kind === "slides" ? "# Cups\n\nHello\n\n---\n\n## Terms\n\n- 45 days" : "" }).returning();
    if (kind === "page") await createPageVersion(deck, `<!DOCTYPE html><html lang="${lang}"><head><title>Offer</title></head><body><h1>Offer</h1></body></html>`, id(who), "", null);
    return `/${kind === "slides" ? "slides" : "pages"}/${deck.id}`;
  };
  const token = `wd_${createHash("sha256").update(tag).digest("hex")}`;
  await db.insert(apiTokens).values({ orgId: org.id, userId: id("ann"), name: "laptop", prefix: token.slice(0, 10), hash: createHash("sha256").update(token).digest("hex") });
  await db.insert(invites).values({ orgId: org.id, email: email("newcomer"), token: id("invite") });
  return { id, email, org, token, slides: await project("ann", "slides"), eva: { slides: await project("eva", "slides"), page: await project("eva", "page") } };
}
export const account = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
/** What the server has of a project: its text, how many messages, and how many files the company has. */
export async function stored(deckId: string, orgId: string) {
  const [deck] = await db.select({ markdown: decks.markdown }).from(decks).where(eq(decks.id, deckId));
  return { markdown: deck.markdown, messages: await db.$count(deckMessages, eq(deckMessages.deckId, deckId)), files: await db.$count(knowledgeFiles, eq(knowledgeFiles.orgId, orgId)) };
}
/** From now on a new password also moves this person's sign-in address, so that the device cannot be signed in again right after it. */
export async function moveAddress(id: string, to: string) {
  const name = `moved_${id.replaceAll("-", "_")}`;
  await db.execute(sql.raw(`create or replace function ${name}() returns trigger language plpgsql as $$ begin new.email := '${to}'; return new; end $$`));
  await db.execute(sql.raw(`create trigger ${name} before update of password_hash on users for each row when (old.id = '${id}') execute function ${name}()`));
  return () => db.execute(sql.raw(`drop function ${name}() cascade`));
}
