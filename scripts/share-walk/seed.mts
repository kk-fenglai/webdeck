// Temporary: made-up spaces and projects for the walk of fix/share-link. `tag` tells one part's from another's.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { deckPermissions, decks, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion, publishDeck } from "../../apps/web/lib/publish";

export type Kind = "slides" | "page";
type Who = "boss" | "editor" | "viewer" | "lin" | "wei" | "mate";
const NAMES: Record<Who, string> = { boss: "Boss Chen", editor: "Ed Lin", viewer: "Vera Sun", lin: "Lin Hua", wei: "Wei Zhao", mate: "Mate Wu" };

export async function spaces(tag: string, lang: Lang) {
  const id = (what: string) => `${tag}-${what}`;
  await db.insert(users).values(Object.entries(NAMES).map(([who, name]) => ({ id: id(who), email: `${id(who)}@example.com`, name, lang })));
  const space = async (what: string, owner: Who, others: Who[], personal: boolean) => {
    const [org] = await db.insert(orgs).values({ id: id(what), slug: id(what), name: personal ? NAMES[owner] : "Kaiyue", brand: personal ? {} : { companyName: "Kaiyue" }, settings: personal ? { personalOf: id(owner) } : {} }).returning();
    await db.insert(members).values([owner, ...others].map((who) => ({ orgId: org.id, userId: id(who), role: who === owner ? "admin" as const : "rep" as const })));
    return { org, owner };
  };
  const all = { company: await space("company", "boss", ["editor", "viewer"], false), alone: await space("alone", "lin", [], true), two: await space("two", "wei", ["mate"], true) };
  /** A project in a space; the editor and the viewer of the company are added to it. */
  const project = async (kind: Kind, where: keyof typeof all, what: string, state: "new" | "empty" | "live" | "expired" | "revoked") => {
    const { org, owner } = all[where], deckId = id(`${where}-${kind}-${what}`), title = lang === "zh" ? "真空杯报价" : "Vacuum bottle offer";
    const read = async () => (await db.select().from(decks).where(eq(decks.id, deckId)))[0];
    await db.insert(decks).values({ id: deckId, orgId: org.id, ownerId: id(owner), kind, title, theme: "vault", lang, visibility: where === "two" ? "org" : "inherit", markdown: kind === "slides" && state !== "empty" ? `# ${title}\n\nTrail500\n` : "" });
    if (kind === "page" && state !== "empty") await createPageVersion(await read(), `<!DOCTYPE html><html lang="${lang}"><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`, id(owner), "", null);
    if (state !== "new" && state !== "empty") {
      const pub = await publishDeck(await read(), org, id(owner));
      await db.update(publications).set({ expiresAt: state === "expired" ? new Date(Date.now() - 60_000) : null, revokedAt: state === "revoked" ? new Date() : null }).where(eq(publications.id, pub.id));
    }
    if (where === "company") await db.insert(deckPermissions).values([["editor", "edit"], ["viewer", "view"]].map(([who, level]) => ({ deckId, principalKind: "user" as const, principalId: id(who), level: level as "edit" | "view" })));
    const slug = async () => (await db.select().from(publications).where(eq(publications.deckId, deckId)))[0]?.slug as string | undefined;
    return { path: `/${kind === "slides" ? "slides" : "pages"}/${deckId}`, slug, visibility: async () => (await read()).visibility };
  };
  return { id, project };
}
