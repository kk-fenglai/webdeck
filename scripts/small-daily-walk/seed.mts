// Temporary: made-up companies for the walk of fix/small-daily.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckVersions, members, orgs, productCards, publications, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion } from "../../apps/web/lib/publish";

export const BRAND = { primary: "#0b5fff", secondary: "#ffb000" };
export const TITLE = { zh: "Alpine 橱柜报价单", en: "Alpine kitchen cabinets" };

/** A company with its own colours and one admin, a project of each kind, and two product cards: one with a minimum order, one without details. */
export async function company(id: string, lang: Lang) {
  const ann = `${id}-ann`, title = TITLE[lang];
  await db.insert(users).values({ id: ann, email: `${ann}@example.com`, name: "Ann Lin", lang });
  await db.insert(orgs).values({ id, slug: id, name: `Kaiyue ${id}`, brand: BRAND });
  await db.insert(members).values({ orgId: id, userId: ann, role: "admin" });
  const [slides, page] = await db.insert(decks).values((["slides", "page"] as const).map((kind) => ({
    id: `${id}-${kind}`, orgId: id, ownerId: ann, kind, title, lang: lang === "zh" ? "zh-CN" : "en", markdown: kind === "slides" ? `# ${title}\n\nKaiyue` : "",
  }))).returning();
  await createPageVersion(page, `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`, ann, "", null);
  await db.insert(productCards).values([{ orgId: id, model: "K-200", name: "Cabinet", specs: {}, moq: { value: "30" }, approved: true }, { orgId: id, model: "K-300", name: "Drawer", specs: {}, approved: true }]);
  return { id, ann, slides: { id: slides.id, path: `/slides/${slides.id}` }, page: { id: page.id, path: `/pages/${page.id}` } };
}
export type Company = Awaited<ReturnType<typeof company>>;

export const project = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
export const isPublished = async (id: string) => (await db.select({ id: publications.id }).from(publications).where(eq(publications.deckId, id))).length === 1;
/** The document of the project's current version, or an empty text before there is one. */
export const written = async (id: string) => {
  const now = await project(id);
  return now?.currentVersionId ? (await db.select({ html: deckVersions.html }).from(deckVersions).where(eq(deckVersions.id, now.currentVersionId)))[0].html : "";
};
