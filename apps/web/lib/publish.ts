import { and, desc, eq } from "drizzle-orm";
import { buildDeck, esc, type DeckData } from "@webdeck/deck";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { db, type Db, type schema } from "@/lib/db";
import { decks, deckVersions, publications, orgs, deckTranslations, publicationLangs } from "@/lib/db/schema";
import { shortSlug } from "@/lib/ids";
import { hashPassword } from "@/lib/crypto";
import { shareUrl } from "@/lib/urls";

type Deck = typeof decks.$inferSelect;
type Org = typeof orgs.$inferSelect;
/** The db itself or an open transaction on it (node-postgres). */
export type DbExecutor = Db | Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];

/** Renders a deck's Markdown into the single-file HTML that gets stored and served. */
export function renderDeckHtml(deck: Pick<Deck, "title" | "lang" | "theme" | "customerName">, org: Pick<Org, "brand" | "name">, markdown: string, slug?: string, data?: DeckData) {
  const company = org.brand.companyName || org.name;
  const description = deck.customerName ? `${company} · Proposal for ${deck.customerName}` : `${company} · Proposal`;
  const og = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(deck.title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:site_name" content="${esc(company)}">`,
    slug ? `<meta property="og:url" content="${esc(shareUrl(slug))}">` : "",
    `<meta name="robots" content="noindex">`,
  ].join("\n");
  return buildDeck(markdown, {
    meta: { title: deck.title, lang: deck.lang, theme: deck.theme, description },
    brand: { primary: org.brand.primary, secondary: org.brand.secondary },
    head: og + "\n",
    data,
  });
}

/** Saves a new immutable version of the deck and points the deck at it. `data` (reports) is rendered and snapshotted with it. */
export async function createVersion(deck: Deck, org: Org, markdown: string, userId: string, note?: string, data?: DeckData, exec: DbExecutor = db) {
  const [last] = await exec.select({ version: deckVersions.version }).from(deckVersions).where(eq(deckVersions.deckId, deck.id)).orderBy(desc(deckVersions.version)).limit(1);
  const version = (last?.version ?? 0) + 1;
  const built = renderDeckHtml(deck, org, markdown, undefined, data);
  const [row] = await exec.insert(deckVersions).values({
    deckId: deck.id, version, markdown, html: built.html, slides: built.slides, slideTitles: built.slideTitles, note, data, createdBy: userId,
  }).returning();
  await exec.update(decks).set({ markdown, currentVersionId: row.id, updatedAt: new Date() }).where(eq(decks.id, deck.id));
  // translations were made from an older version → need re-sync (PRD 5.4)
  if (last && markdown !== deck.markdown) await exec.update(deckTranslations).set({ stale: true }).where(eq(deckTranslations.deckId, deck.id));
  return row;
}

export type PublishSettings = { password?: string | null; clearPassword?: boolean; expiresAt?: Date | null; requireEmail?: boolean };

/** Creates or updates the publication for a deck so the short link serves the deck's current version. */
export async function publishDeck(deck: Deck, org: Org, userId: string, settings: PublishSettings = {}) {
  let versionId = deck.currentVersionId;
  let version: number | null = null;
  if (versionId) {
    const [v] = await db.select({ id: deckVersions.id, version: deckVersions.version, markdown: deckVersions.markdown }).from(deckVersions).where(eq(deckVersions.id, versionId)).limit(1);
    if (v && v.markdown === deck.markdown) version = v.version; else versionId = null;
  }
  if (!versionId) {
    const v = await createVersion(deck, org, deck.markdown, userId, "publish");
    versionId = v.id; version = v.version;
  }
  const [existing] = await db.select().from(publications).where(eq(publications.deckId, deck.id)).limit(1);
  const patch: Partial<typeof publications.$inferInsert> = { versionId: versionId!, version: version!, revokedAt: null, updatedAt: new Date() };
  if (settings.clearPassword) patch.passwordHash = null;
  else if (settings.password) patch.passwordHash = await hashPassword(settings.password);
  if (settings.expiresAt !== undefined) patch.expiresAt = settings.expiresAt;
  if (settings.requireEmail !== undefined) patch.requireEmail = settings.requireEmail;

  let pub: typeof publications.$inferSelect;
  if (existing) {
    [pub] = await db.update(publications).set(patch).where(eq(publications.id, existing.id)).returning();
  } else {
    let slug = shortSlug();
    for (let i = 0; i < 5; i++) {
      const [clash] = await db.select({ id: publications.id }).from(publications).where(eq(publications.slug, slug)).limit(1);
      if (!clash) break;
      slug = shortSlug();
    }
    [pub] = await db.insert(publications).values({ deckId: deck.id, orgId: deck.orgId, slug, versionId: versionId!, version: version!, ...patch }).returning();
  }
  await db.update(decks).set({ status: "published", updatedAt: new Date() }).where(eq(decks.id, deck.id));
  await snapshotLanguages(deck, org, pub.id, version!);
  return pub;
}

/** Renders every translation into HTML and stores it next to the publication, so the reader can switch languages. */
export async function snapshotLanguages(deck: Deck, org: Org, publicationId: string, version: number) {
  const trs = await db.select().from(deckTranslations).where(eq(deckTranslations.deckId, deck.id));
  const [pub] = await db.select({ slug: publications.slug }).from(publications).where(eq(publications.id, publicationId)).limit(1);
  await db.delete(publicationLangs).where(eq(publicationLangs.publicationId, publicationId));
  if (!trs.length) return;
  const rows = trs.map((t) => ({ publicationId, lang: t.lang, version, html: renderDeckHtml({ ...deck, lang: t.lang }, org, t.markdown, pub?.slug).html }));
  await db.insert(publicationLangs).values(rows);
}

export async function loadPublicationLangs(publicationId: string) {
  return db.select({ lang: publicationLangs.lang, html: publicationLangs.html }).from(publicationLangs).where(eq(publicationLangs.publicationId, publicationId));
}

export async function revokePublication(deckId: string) {
  await db.update(publications).set({ revokedAt: new Date(), updatedAt: new Date() }).where(eq(publications.deckId, deckId));
  await db.update(decks).set({ status: "revoked", updatedAt: new Date() }).where(eq(decks.id, deckId));
}

export async function loadPublication(slug: string) {
  const [row] = await db
    .select({ pub: publications, deck: decks, org: orgs, html: deckVersions.html, slides: deckVersions.slides })
    .from(publications)
    .innerJoin(decks, eq(decks.id, publications.deckId))
    .innerJoin(orgs, eq(orgs.id, publications.orgId))
    .innerJoin(deckVersions, eq(deckVersions.id, publications.versionId))
    .where(and(eq(publications.slug, slug)))
    .limit(1);
  return row ?? null;
}
