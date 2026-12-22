import { revalidatePath } from "next/cache";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { buildDeck, decodeEntities, esc, type DeckData } from "@webdeck/deck";
import { themeCss } from "@webdeck/deck/theme-css";
import { db, withTransaction, type Db, type Tx } from "@/lib/db";
import { contentLang, htmlLang, pageText, slidesText } from "@/lib/content-lang";
import { provisionalTitle } from "@/lib/first-turn";
import { decks, deckMessages, deckSources, deckVersions, publications, orgs, deckTranslations, publicationLangs, departments, users, knowledgeFiles } from "@/lib/db/schema";
import { shortSlug } from "@/lib/ids";
import { hashPassword } from "@/lib/crypto";
import { shareUrl } from "@/lib/urls";
import { publishedAtOf, reportEmbed } from "@/lib/slides/content";
import { loadDeckData } from "@/lib/slides/store";

type Deck = typeof decks.$inferSelect;
type Org = typeof orgs.$inferSelect;
/** The db itself or an open transaction (either driver). */
export type DbExecutor = Db | Tx;

/** Renders a deck's Markdown into the single-file HTML that gets stored and served. */
export function renderDeckHtml(deck: Pick<Deck, "title" | "lang" | "theme" | "customerName" | "kind">, org: Pick<Org, "brand" | "name">, markdown: string, slug?: string, data?: DeckData, embedData?: Record<string, unknown>, fileNames?: Record<string, string>) {
  const company = org.brand.companyName || org.name;
  const zh = deck.lang.startsWith("zh");
  const description = deck.customerName
    ? `${company} · ${zh ? `给 ${deck.customerName} 的幻灯片` : `Slides for ${deck.customerName}`}`
    : `${company} · ${zh ? "幻灯片" : "Slides"}`;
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
    embedData,
    fileNames,
    themeCss,
  });
}

/** Names of the report's source files (deck_sources), shown under charts; files no longer attached show as deleted. */
export async function sourceFileNames(deckId: string, exec: DbExecutor = db): Promise<Record<string, string>> {
  const rows = await exec.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(deckSources)
    .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deckId));
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}

/** Saves a new immutable version of the deck, in the language `deck.lang` names, and points the deck at it. `data` (reports) is rendered and snapshotted with it; `embedFor` (published reports) builds the embedded data copy once the version number is known. */
export async function createVersion(deck: Deck, org: Org, markdown: string, userId: string, note?: string, data?: DeckData, exec: DbExecutor = db, embedFor?: (version: number) => Record<string, unknown>) {
  const [last] = await exec.select({ version: deckVersions.version }).from(deckVersions).where(eq(deckVersions.deckId, deck.id)).orderBy(desc(deckVersions.version)).limit(1);
  const version = (last?.version ?? 0) + 1;
  const built = renderDeckHtml(deck, org, markdown, undefined, data, embedFor?.(version), data ? await sourceFileNames(deck.id, exec) : undefined);
  const [row] = await exec.insert(deckVersions).values({
    deckId: deck.id, version, markdown, html: built.html, slides: built.slides, slideTitles: built.slideTitles, note, data, createdBy: userId,
  }).returning();
  await exec.update(decks).set({ markdown, lang: deck.lang, currentVersionId: row.id, updatedAt: new Date() }).where(eq(decks.id, deck.id));
  // translations were made from an older version → need re-sync (PRD 5.4)
  if (last && markdown !== deck.markdown) await exec.update(deckTranslations).set({ stale: true }).where(eq(deckTranslations.deckId, deck.id));
  return row;
}

/** A free page's current version and its source HTML; null before its first version. */
export async function currentPageVersion(deckId: string): Promise<{ versionId: string; html: string } | null> {
  const [row] = await db.select({ versionId: deckVersions.id, html: deckVersions.html }).from(decks)
    .innerJoin(deckVersions, eq(deckVersions.id, decks.currentVersionId)).where(eq(decks.id, deckId)).limit(1);
  return row ?? null;
}

export const STALE_PAGE = "页面在这期间有了新版本，请再试一次";

/** The text of the document's <title>, when it names something (not a [[…]] placeholder). */
function documentTitle(html: string): string | null {
  const text = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = text ? decodeEntities(text).replace(/\s+/g, " ").trim() : "";
  return title && !title.includes("[[") ? title.slice(0, 120) : null;
}

/**
 * Saves a free page's HTML source as its next version, with the assistant's reply when there is one, in one transaction.
 * The deck row is locked first, so two saves cannot take the same version number, and the save fails with STALE_PAGE
 * unless the page is still at `base`, the version the turn started from (null for a first draft). A page still named after the sentence
 * that started it (`note` on the first version) takes the document's <title> as its name. `lang` is the language its writer named.
 */
export async function createPageVersion(deck: Deck, html: string, userId: string, note: string, base: string | null, reply?: string, lang?: string | null): Promise<{ versionId: string; version: number }> {
  const { saved, renamed } = await withTransaction(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh) throw new Error("页面不存在");
    if (fresh.currentVersionId !== base) throw new Error(STALE_PAGE);
    const named = documentTitle(html);
    const title = !fresh.currentVersionId && named && fresh.title === provisionalTitle(note) ? named : null;
    const [last] = await tx.select({ version: deckVersions.version }).from(deckVersions).where(eq(deckVersions.deckId, deck.id)).orderBy(desc(deckVersions.version)).limit(1);
    const version = (last?.version ?? 0) + 1;
    const [row] = await tx.insert(deckVersions).values({
      deckId: deck.id, version, markdown: "", html, slides: 1, slideTitles: [title ?? fresh.title], note: note.slice(0, 200), createdBy: userId,
    }).returning();
    await tx.update(decks).set({ currentVersionId: row.id, lang: lang ?? contentLang(pageText(html), fresh.lang), updatedAt: new Date(), ...(title ? { title } : {}) }).where(eq(decks.id, deck.id));
    if (reply !== undefined) await tx.insert(deckMessages).values({ deckId: deck.id, userId: null, role: "assistant", content: reply });
    return { saved: { versionId: row.id, version }, renamed: !!title };
  });
  // the version is committed: a failed cache refresh must not report the turn as unsaved
  if (renamed) {
    try { revalidatePath("/home"); } catch (e) { console.error("[webdeck] revalidate after page rename", e); }
  }
  return saved;
}

export type PublishSettings = { password?: string | null; clearPassword?: boolean; expiresAt?: Date | null; requireEmail?: boolean };

async function reportEmbedFor(deck: Deck, data: DeckData, exec: DbExecutor) {
  const [dept] = deck.departmentId ? await exec.select({ name: departments.name }).from(departments).where(eq(departments.id, deck.departmentId)).limit(1) : [];
  const [owner] = await exec.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, deck.ownerId)).limit(1);
  const fileIds = [...new Set(Object.values(data.values).flatMap((v) => (v.source && "fileId" in v.source ? [v.source.fileId] : [])))];
  const userIds = [...new Set(Object.values(data.values).flatMap((v) => (v.edited ? [v.edited.by] : [])))];
  const [files, editors] = await Promise.all([
    fileIds.length ? exec.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(knowledgeFiles).where(and(eq(knowledgeFiles.orgId, deck.orgId), inArray(knowledgeFiles.id, fileIds))) : [],
    userIds.length ? exec.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, userIds)) : [],
  ]);
  const names = {
    files: Object.fromEntries(files.map((f) => [f.id, f.name])),
    users: Object.fromEntries(editors.flatMap((u) => (u.name ? [[u.id, u.name]] : []))),
  };
  return (version: number, publishedAt = new Date()) => reportEmbed(deck, dept?.name ?? null, owner?.name || null, version, data, publishedAt, names);
}

/**
 * Creates or updates the publication for a deck so the short link serves the deck's current version.
 * Pass an open transaction as `exec` (with the deck row locked and re-read) so nothing interleaves.
 */
export async function publishDeck(draft: Deck, org: Org, userId: string, settings: PublishSettings = {}, exec: DbExecutor = db) {
  // before anything is rendered, so a page recorded in the wrong language is published in its own
  const deck = { ...draft, lang: contentLang(slidesText(draft.markdown), draft.lang) };
  const { versionId, version } = await versionToPublish(deck, org, userId, exec);
  const [existing] = await exec.select().from(publications).where(eq(publications.deckId, deck.id)).limit(1);
  const patch: Partial<typeof publications.$inferInsert> = { versionId, version, revokedAt: null, updatedAt: new Date() };
  if (settings.clearPassword) patch.passwordHash = null;
  else if (settings.password) patch.passwordHash = await hashPassword(settings.password);
  if (settings.expiresAt !== undefined) patch.expiresAt = settings.expiresAt;
  if (settings.requireEmail !== undefined) patch.requireEmail = settings.requireEmail;

  let pub: typeof publications.$inferSelect;
  if (existing) {
    [pub] = await exec.update(publications).set(patch).where(eq(publications.id, existing.id)).returning();
  } else {
    let slug = shortSlug();
    for (let i = 0; i < 5; i++) {
      const [clash] = await exec.select({ id: publications.id }).from(publications).where(eq(publications.slug, slug)).limit(1);
      if (!clash) break;
      slug = shortSlug();
    }
    [pub] = await exec.insert(publications).values({ deckId: deck.id, orgId: deck.orgId, slug, versionId, version, ...patch }).returning();
  }
  await exec.update(decks).set({ status: "published", updatedAt: new Date() }).where(eq(decks.id, deck.id));
  // a free page is one document with no translations
  if (deck.kind !== "page") await snapshotLanguages(deck, org, pub.id, version, exec);
  return pub;
}

/**
 * Whether publishing now would write exactly the page `current` already is: `render` gives the page as it would be
 * published under that number and time. False for a version that was never published.
 */
export function alreadyPublished(current: { version: number; html: string }, render: (version: number, publishedAt: Date) => string): boolean {
  const at = publishedAtOf(current.html);
  return at !== null && render(current.version, at) === current.html;
}

/**
 * The version the link will serve. A free page's version is already its served source, so its current version is
 * published unchanged. Slides get a fresh one, unless their current version is this same page already published: a
 * double click, or a change to the link's settings only.
 */
async function versionToPublish(deck: Deck, org: Org, userId: string, exec: DbExecutor): Promise<{ versionId: string; version: number }> {
  const current = deck.currentVersionId
    ? (await exec.select({ id: deckVersions.id, version: deckVersions.version, html: deckVersions.html }).from(deckVersions).where(eq(deckVersions.id, deck.currentVersionId)).limit(1))[0]
    : undefined;
  if (deck.kind === "page") {
    if (!current) throw new Error("还没有内容");
    return { versionId: current.id, version: current.version };
  }
  const loaded = await loadDeckData(deck.id, exec);
  // the rows come in no fixed order, and the page's data copy keeps the order it is given
  const byKey = <T,>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  const data = { values: byKey(loaded.values), charts: byKey(loaded.charts) };
  // compared as rendered pages: title, period, department, author and brand live only in the HTML
  const [embedFor, names] = await Promise.all([reportEmbedFor(deck, data, exec), sourceFileNames(deck.id, exec)]);
  if (current && alreadyPublished(current, (version, at) => renderDeckHtml(deck, org, deck.markdown, undefined, data, embedFor(version, at), names).html)) {
    return { versionId: current.id, version: current.version };
  }
  const v = await createVersion(deck, org, deck.markdown, userId, "publish", data, exec, embedFor);
  return { versionId: v.id, version: v.version };
}

/**
 * Renders every translation into HTML and stores it next to the publication, so the reader can switch languages. Each
 * language is rendered with the published version's numbers, so every language shows the same values. A translation into
 * the language the published version is itself written in is left out.
 */
export async function snapshotLanguages(deck: Deck, org: Org, publicationId: string, version: number, exec: DbExecutor = db) {
  const [pub] = await exec.select({ slug: publications.slug, data: deckVersions.data, html: deckVersions.html }).from(publications)
    .innerJoin(deckVersions, eq(deckVersions.id, publications.versionId)).where(eq(publications.id, publicationId)).limit(1);
  await exec.delete(publicationLangs).where(eq(publicationLangs.publicationId, publicationId));
  if (!pub) return;
  const trs = await exec.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, deck.id), ne(deckTranslations.lang, htmlLang(pub.html) ?? deck.lang)));
  if (!trs.length) return;
  const data = pub.data ?? undefined;
  const [embedFor, names] = data ? await Promise.all([reportEmbedFor(deck, data, exec), sourceFileNames(deck.id, exec)]) : [undefined, undefined];
  const rows = trs.map((t) => ({
    publicationId, lang: t.lang, version,
    html: renderDeckHtml({ ...deck, lang: t.lang }, org, t.markdown, pub.slug, data, embedFor?.(version), names).html,
  }));
  await exec.insert(publicationLangs).values(rows);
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
