import { isDeepStrictEqual } from "node:util";
import { revalidatePath } from "next/cache";
import { and, desc, eq, ne, notInArray } from "drizzle-orm";
import { buildDeck, esc, readerData, type Audience, type DeckData } from "@webdeck/deck";
import { themeCss } from "@webdeck/deck/theme-css";
import { senderOf } from "@/lib/author";
import { db, withTransaction, type Db, type Tx } from "@/lib/db";
import { contentLang, pageText, slidesLang, slidesText } from "@/lib/content-lang";
import { followTitle } from "@/lib/first-turn";
import { decks, deckMessages, deckSources, deckVersions, publications, orgs, deckTranslations, publicationLangs, knowledgeFiles } from "@/lib/db/schema";
import { logFailure, UserError } from "@/lib/errors";
import { shortSlug } from "@/lib/ids";
import { hashPassword } from "@/lib/crypto";
import { shareUrl } from "@/lib/urls";
import { documentTitle, publicHtml, publishedTitle, shareDescription, themeOf, wasPublished } from "@/lib/public-html";
import { loadDeckData, replaceDeckData } from "@/lib/slides/store";
import { isTranslationOf } from "@/lib/slides/translations";
import { markOf, nextVersion, writeDraft, type KeptNote, type ReplacedNote } from "@/lib/slides/draft";
import { BY_HAND, MAX_PAGE_CHARS } from "@/lib/pages/finished";
import { busyMessage, lockHolderName, lockState } from "@/lib/pages/lock";
import { htmlMark, replaceRun } from "@/lib/pages/text-runs";
import { versionAfter, type Change } from "@/lib/pages/version-id";
import { msg } from "@/lib/i18n/errors";

type Deck = typeof decks.$inferSelect;
type Org = typeof orgs.$inferSelect;
/** The db itself or an open transaction (either driver). */
export type DbExecutor = Db | Tx;

/** Renders a deck's Markdown into the single-file HTML that gets stored and served. */
export function renderDeckHtml(deck: Pick<Deck, "title" | "lang" | "theme" | "customerName" | "kind">, org: Pick<Org, "brand" | "name">, markdown: string, audience: Audience, slug?: string) {
  const company = senderOf(org) ?? "Allpage";
  const description = shareDescription(company, deck.customerName, deck.lang);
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
    ...audience,
    themeCss,
  });
}

/** Names of the report's source files (deck_sources), shown under charts; files no longer attached show as deleted. */
export async function sourceFileNames(deckId: string, exec: DbExecutor = db): Promise<Record<string, string>> {
  const rows = await exec.select({ id: knowledgeFiles.id, name: knowledgeFiles.name }).from(deckSources)
    .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deckId));
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}

/**
 * The draft as readers would get it: every way it reaches someone without being published goes through here (presenting
 * it, looking at one of its languages, the downloaded page, the PDF). `sources` adds the source names under its charts.
 */
export async function draftForReaders(deck: Deck, org: Org, { sources = false } = {}): Promise<string> {
  const [data, names] = await Promise.all([loadDeckData(deck.id), sources ? sourceFileNames(deck.id) : undefined]);
  return renderDeckHtml(deck, org, deck.markdown, { for: "readers", data: readerData(data, names) }).html;
}

/** Adds a version without making it the draft. The deck row must be locked. */
async function addVersion(deck: Deck, org: Org, markdown: string, userId: string, note: string | undefined, data: DeckData | undefined, exec: DbExecutor, publishedAt?: Date) {
  const version = await nextVersion(exec, deck.id);
  const built = renderDeckHtml(deck, org, markdown, publishedAt
    ? { for: "readers", publishedAt, data: data && readerData(data) }
    : { for: "studio", fileNames: await sourceFileNames(deck.id, exec), data });
  const [row] = await exec.insert(deckVersions).values({
    deckId: deck.id, version, markdown, html: built.html, slides: built.slides, slideTitles: built.slideTitles, note, data, createdBy: userId,
  }).returning();
  return row;
}

/** Keeps Markdown that is not the draft, so that nothing anyone wrote is lost: people find it in the version list and can go back to it. */
export const keepVersion = (deck: Deck, org: Org, markdown: string, userId: string, note: KeptNote, data: DeckData, exec: DbExecutor) =>
  addVersion(deck, org, markdown, userId, note, data, exec);

const sameDraft = (a: { markdown: string; data: DeckData | null }, b: { markdown: string; data: DeckData | null }) =>
  a.markdown === b.markdown && isDeepStrictEqual(a.data ?? { values: {}, charts: {} }, b.data ?? { values: {}, charts: {} });

/**
 * Puts `next` in the place of the draft and its numbers, as the newest version. What people type is only in the draft, so
 * this is the one way to replace it for them: a draft that no version holds becomes one first, under `note`, in the same
 * transaction. When it cannot be kept, this throws and nothing may be replaced. `deck` is the row as locked in `tx`,
 * before any change; `next.as` is what of it changes with the content. `before` is the version that holds what was
 * replaced, null when the draft was empty or `next` is the same.
 */
export async function replaceDraft(deck: Deck, org: Org, userId: string, note: ReplacedNote, next: {
  markdown: string; data: DeckData; note: string; as?: Partial<Pick<Deck, "title" | "theme" | "lang">>;
}, tx: Tx): Promise<{ version: typeof deckVersions.$inferSelect; before: number | null }> {
  const draft = { markdown: deck.markdown, data: await loadDeckData(deck.id, tx) };
  let before: number | null = null;
  if (draft.markdown.trim() && !sameDraft(draft, next)) {
    const held = { version: deckVersions.version, markdown: deckVersions.markdown, data: deckVersions.data };
    const [newest] = await tx.select(held).from(deckVersions).where(eq(deckVersions.deckId, deck.id)).orderBy(desc(deckVersions.version)).limit(1);
    // a version kept beside the draft can be newer than the one the draft came from
    const [current] = deck.currentVersionId ? await tx.select(held).from(deckVersions).where(eq(deckVersions.id, deck.currentVersionId)).limit(1) : [];
    const holder = [current, newest].find((v) => v && sameDraft(draft, v)) ?? (await keepVersion(deck, org, draft.markdown, userId, note, draft.data, tx));
    before = holder.version;
  }
  await replaceDeckData(deck.id, next.data, tx);
  return { version: await createVersion({ ...deck, ...next.as }, org, next.markdown, userId, next.note, next.data, tx), before };
}

/**
 * Saves a new immutable version of the deck, in the language `deck.lang` names, and points the deck at it. `data` is rendered and snapshotted with it; `publishedAt` makes it the page readers get.
 * `deck.markdown` is the draft the new one was made from: when it is no longer the draft, this throws and the transaction must be given up.
 */
async function createVersion(deck: Deck, org: Org, markdown: string, userId: string, note?: string, data?: DeckData, exec: DbExecutor = db, publishedAt?: Date) {
  const row = await addVersion(deck, org, markdown, userId, note, data, exec, publishedAt);
  if (!(await writeDraft(exec, deck.id, markOf(deck.markdown), { markdown, lang: deck.lang, currentVersionId: row.id, updatedAt: new Date() }))) throw new UserError(msg("slides.changed"));
  return row;
}

/** A free page's current version and its source HTML; null before its first version. */
export async function currentPageVersion(deckId: string): Promise<{ versionId: string; html: string; note: string } | null> {
  const [row] = await db.select({ versionId: deckVersions.id, html: deckVersions.html, note: deckVersions.note }).from(decks)
    .innerJoin(deckVersions, eq(deckVersions.id, decks.currentVersionId)).where(eq(decks.id, deckId)).limit(1);
  return row ?? null;
}

/** Writes a free page's version and points the page at it. The deck row must be locked. */
async function addPageVersion(tx: Tx, deck: Deck, v: { id?: string; version: number; html: string; title: string; note: string; userId: string; lang?: string | null; createdAt?: Date }) {
  const [row] = await tx.insert(deckVersions).values({
    id: v.id, deckId: deck.id, version: v.version, markdown: "", html: v.html, slides: 1, slideTitles: [v.title], note: v.note.slice(0, 200), createdBy: v.userId, createdAt: v.createdAt,
  }).returning();
  await tx.update(decks).set({ currentVersionId: row.id, lang: v.lang ?? contentLang(pageText(v.html), deck.lang), updatedAt: new Date(), title: v.title }).where(eq(decks.id, deck.id));
  return { versionId: row.id, version: v.version };
}

/** Changes made by hand one after another are one version for this long, counted from the first. */
const BY_HAND_MS = 30 * 60_000;

/**
 * Changes one run of a free page's words by hand (replaceRun), at `base`, the version the person saw. Everything is
 * looked at with the deck row locked: an AI turn takes its lock in that row, and publishing locks it as well.
 * A version never changes, so this one is new too; it takes the place, the number and the time of the one before when that
 * came from the same person changing words just before and no reader got it. Its id is its own (versionAfter).
 */
export async function savePageText(deckId: string, userId: string, change: Change): Promise<{ versionId: string; version: number; mark: string }> {
  return withTransaction(async (tx) => {
    const [deck] = await tx.select().from(decks).where(eq(decks.id, deckId)).for("update");
    if (!deck) throw new UserError(msg("page.missing"));
    const now = new Date();
    if (lockState(deck, userId, now) !== "free") throw new UserError(busyMessage(await lockHolderName(deckId, userId, now, tx)));
    const [last] = deck.currentVersionId === change.base ? await tx.select().from(deckVersions).where(eq(deckVersions.id, change.base)).limit(1) : [];
    if (!last) throw new UserError(msg("page.stale"));
    const made = replaceRun(last.html, change.run, change.was, change.text);
    if ("refused" in made) throw new UserError(msg(made.refused === "empty" ? "text.empty" : "text.changed"));
    if (made.html.length > MAX_PAGE_CHARS) throw new UserError(msg("html.long", { max: MAX_PAGE_CHARS }));
    // publishing records a second title (versionToPublish), which stays when the link moves on
    const published = last.slideTitles.length > 1;
    const goesOn = last.note === BY_HAND && last.createdBy === userId && !published && now.getTime() - last.createdAt.getTime() < BY_HAND_MS;
    if (goesOn) await tx.delete(deckVersions).where(eq(deckVersions.id, last.id));
    const mark = htmlMark(made.html);
    const saved = await addPageVersion(tx, deck, {
      id: versionAfter(change, mark), version: goesOn ? last.version : await nextVersion(tx, deckId), createdAt: goesOn ? last.createdAt : undefined,
      html: made.html, title: deck.title, note: BY_HAND, userId,
    });
    return { ...saved, mark };
  });
}

/**
 * Saves a free page's HTML source as its next version, with the assistant's reply and its notices when there is one, in one transaction.
 * The deck row is locked first, so two saves cannot take the same version number, and the save fails with page.stale
 * unless the page is still at `base`, the version the turn started from (null for a first draft). A page still named after a
 * message to the AI, or after its last version's <title>, takes the document's <title> as its name (followTitle). `lang` is the language its writer named.
 */
export async function createPageVersion(deck: Deck, html: string, userId: string, note: string, base: string | null, reply?: { text: string; notices: string[] }, lang?: string | null, pay?: (tx: Tx) => Promise<unknown>): Promise<{ versionId: string; version: number }> {
  const { saved, renamed } = await withTransaction(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh) throw new UserError(msg("page.missing"));
    if (fresh.currentVersionId !== base) throw new UserError(msg("page.stale"));
    const [before] = base ? await tx.select({ html: deckVersions.html }).from(deckVersions).where(eq(deckVersions.id, base)).limit(1) : [];
    const said = await tx.select({ content: deckMessages.content }).from(deckMessages).where(and(eq(deckMessages.deckId, deck.id), eq(deckMessages.role, "user"))).orderBy(deckMessages.createdAt);
    const title = followTitle(fresh.title, before ? documentTitle(before.html) : null, documentTitle(html), said.map((s) => s.content));
    const version = await nextVersion(tx, deck.id);
    const saved = await addPageVersion(tx, fresh, { version, html, title: title ?? fresh.title, note, userId, lang });
    if (reply) await tx.insert(deckMessages).values({ deckId: deck.id, userId: null, role: "assistant", content: reply.text, notices: reply.notices.length ? reply.notices : null });
    await pay?.(tx);
    return { saved, renamed: !!title };
  });
  // the version is committed: a failed cache refresh must not report the turn as unsaved
  if (renamed) {
    try { revalidatePath("/home"); } catch (e) { logFailure("revalidate after page rename", e); }
  }
  return saved;
}

export type PublishSettings = { password?: string | null; clearPassword?: boolean; expiresAt?: Date | null; requireEmail?: boolean };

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
  if (deck.kind !== "page") await snapshotLanguages(deck, org, pub.id, version, exec, { original: deck.markdown, withdrawn: !!existing?.revokedAt });
  return pub;
}

/** Whether readers of `current` already see the page `html`, which is what publishing now would write with the same `data`. False for a version that was never published. */
export const alreadyPublished = (current: string, html: string, data: DeckData | null) => wasPublished(current) && publicHtml(current, data) === publicHtml(html, data);

/**
 * The version the link will serve. A free page's version is already its served source, so its current version is
 * published unchanged; only the title it is published under is recorded with it (publishedTitle). Slides get a fresh
 * one, unless their current version is this same page already published: a
 * double click, or a change to the link's settings only.
 */
async function versionToPublish(deck: Deck, org: Org, userId: string, exec: DbExecutor): Promise<{ versionId: string; version: number }> {
  const current = deck.currentVersionId
    ? (await exec.select({ id: deckVersions.id, version: deckVersions.version, html: deckVersions.html, data: deckVersions.data, slideTitles: deckVersions.slideTitles }).from(deckVersions).where(eq(deckVersions.id, deck.currentVersionId)).limit(1))[0]
    : undefined;
  if (deck.kind === "page") {
    if (!current) throw new UserError(msg("content.none"));
    await exec.update(deckVersions).set({ slideTitles: [current.slideTitles[0] ?? deck.title, deck.title] }).where(eq(deckVersions.id, current.id));
    return { versionId: current.id, version: current.version };
  }
  const data = await loadDeckData(deck.id, exec);
  const publishedAt = new Date();
  // compared as rendered pages: title, theme, customer and brand live only in the HTML. The numbers are compared too, as
  // liveIsOutdated does: a change to one the page does not show is saved with a version, or the studio would go on offering to publish it
  if (current && isDeepStrictEqual(data, current.data ?? { values: {}, charts: {} }) && alreadyPublished(current.html, renderDeckHtml(deck, org, deck.markdown, { for: "readers", publishedAt, data: readerData(data) }).html, data)) {
    return { versionId: current.id, version: current.version };
  }
  const v = await createVersion(deck, org, deck.markdown, userId, "publish", data, exec, publishedAt);
  return { versionId: v.id, version: v.version };
}

/**
 * Stores the page of each language next to the publication, so the reader can switch languages. A translation of `original`,
 * the published version's text, is rendered with that version's numbers and in its theme, so every language shows the same.
 * A language whose translation is of another text keeps the page readers already have, words and numbers, and gets none if it
 * has none: a reader could not tell that it differs from the original. A page from before the link was `withdrawn` does not
 * come back that way. A translation into the language the published version is itself written in is left out.
 */
export async function snapshotLanguages(deck: Deck, org: Org, publicationId: string, version: number, exec: DbExecutor = db, { original, withdrawn = false }: { original?: string; withdrawn?: boolean } = {}) {
  const [pub] = await exec.select({ slug: publications.slug, data: deckVersions.data, html: deckVersions.html, markdown: deckVersions.markdown }).from(publications)
    .innerJoin(deckVersions, eq(deckVersions.id, publications.versionId)).where(eq(publications.id, publicationId)).limit(1);
  if (!pub) return;
  const trs = await exec.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, deck.id), ne(deckTranslations.lang, slidesLang(pub, deck.lang))));
  const matching = trs.filter((t) => isTranslationOf(t, original ?? pub.markdown));
  const staying = withdrawn ? [] : trs.filter((t) => !matching.includes(t)).map((t) => t.lang);
  await exec.delete(publicationLangs).where(and(eq(publicationLangs.publicationId, publicationId), staying.length ? notInArray(publicationLangs.lang, staying) : undefined));
  if (!matching.length) return;
  const publishedAt = new Date();
  const theme = themeOf(pub.html) ?? deck.theme;
  const rows = matching.map((t) => ({
    publicationId, lang: t.lang, version, updatedAt: publishedAt,
    html: renderDeckHtml({ ...deck, lang: t.lang, theme }, org, t.markdown, { for: "readers", publishedAt, data: pub.data ? readerData(pub.data) : undefined }, pub.slug).html,
  }));
  await exec.insert(publicationLangs).values(rows);
}

/**
 * Takes the translations of the live version to its link without publishing a new one: false when no link is live. The deck
 * row is locked as publishing locks it, so the languages belong to the version that is live.
 */
export async function pushLanguages(deckId: string, org: Org): Promise<boolean> {
  return withTransaction(async (tx) => {
    const [deck] = await tx.select().from(decks).where(eq(decks.id, deckId)).for("update");
    const [pub] = await tx.select().from(publications).where(eq(publications.deckId, deckId)).limit(1);
    if (!deck || !pub || pub.revokedAt) return false;
    await snapshotLanguages(deck, org, pub.id, pub.version, tx);
    return true;
  });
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
    .select({ pub: publications, deck: decks, org: orgs, html: deckVersions.html, markdown: deckVersions.markdown, slides: deckVersions.slides, data: deckVersions.data, slideTitles: deckVersions.slideTitles })
    .from(publications)
    .innerJoin(decks, eq(decks.id, publications.deckId))
    .innerJoin(orgs, eq(orgs.id, publications.orgId))
    .innerJoin(deckVersions, eq(deckVersions.id, publications.versionId))
    .where(and(eq(publications.slug, slug)))
    .limit(1);
  if (!row) return null;
  const { slideTitles, ...rest } = row;
  // deck.title is the draft's: what readers see is `title`
  return { ...rest, title: publishedTitle({ kind: row.deck.kind, html: row.html, slideTitles }, row.deck.title) ?? senderOf(row.org) ?? "Allpage" };
}
