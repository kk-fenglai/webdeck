// Temporary: made-up projects for the walk of fix/publish-update. `tag` tells one part's from another's.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion, publishDeck, revokePublication } from "../../apps/web/lib/publish";
export type Kind = "slides" | "page";
export type State = "new" | "live" | "changed" | "guarded" | "revoked";
export async function space(tag: string, lang: Lang) {
  const id = (w: string) => `${tag}-${w}`;
  await db.insert(users).values({ id: id("boss"), email: `${id("boss")}@example.com`, name: "Boss Chen", lang });
  const [org] = await db.insert(orgs).values({ id: id("org"), slug: id("org"), name: "Kaiyue", brand: { companyName: "Kaiyue" }, settings: {} }).returning();
  await db.insert(members).values({ orgId: org.id, userId: id("boss"), role: "admin" });
  const project = async (kind: Kind, state: State, what = "") => {
    const deckId = id(`${kind}-${state}${what}`), title = kind === "slides" ? (lang === "zh" ? "四季度销售汇报" : "Q4 sales review") : (lang === "zh" ? "公司年会通知" : "Annual party notice");
    const html = (body: string) => `<!DOCTYPE html><html lang="${lang}"><head><title>${title}</title></head><body style="font-family:sans-serif;padding:48px"><h1>${title}</h1><p>${body}</p></body></html>`;
    const read = async () => (await db.select().from(decks).where(eq(decks.id, deckId)))[0];
    await db.insert(decks).values({ id: deckId, orgId: org.id, ownerId: id("boss"), kind, title, theme: "vault", lang, visibility: "inherit", markdown: kind === "slides" ? `# ${title}\n\nFirst\n` : "" });
    if (kind === "page") await createPageVersion(await read(), html("First"), id("boss"), "", null);
    if (state !== "new") await publishDeck(await read(), org, id("boss"), state === "guarded" ? { password: "a-made-up-one", expiresAt: new Date("2027-01-31T15:59:59Z") } : {});
    const change = async (body = "Second") => {
      if (kind === "slides") await db.update(decks).set({ markdown: `# ${title}\n\n${body}\n`, updatedAt: new Date() }).where(eq(decks.id, deckId));
      else { const d = await read(); await createPageVersion(d, html(body), id("boss"), "", d.currentVersionId); }
    };
    if (state === "changed") await change();
    if (state === "revoked") await revokePublication(deckId);
    return { path: `/${kind === "slides" ? "slides" : "pages"}/${deckId}`, change, pub: async () => (await db.select().from(publications).where(eq(publications.deckId, deckId)))[0] };
  };
  return { id, project };
}
