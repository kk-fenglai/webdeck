import { isDeepStrictEqual } from "node:util";
import { and, eq, ne } from "drizzle-orm";
import { senderOf } from "@/lib/author";
import { contentLang, slidesText } from "@/lib/content-lang";
import { withTransaction } from "@/lib/db";
import { decks, deckTranslations, deckVersions, publicationLangs, publications, type orgs } from "@/lib/db/schema";
import { UserError } from "@/lib/errors";
import { publicHtml, publishedCompany, publishedTitle } from "@/lib/public-html";
import { publishDeck, updateLinkSettings, type DbExecutor, type PublishSettings } from "@/lib/publish";
import { accessFor } from "@/lib/slides/permissions";
import { linkSettings, publishProblem } from "@/lib/slides/sharing";
import { outdatedLangs } from "@/lib/slides/translations";
import { publishMark } from "@/lib/slides/draft";
import { loadDeckData } from "@/lib/slides/store";
import { msg } from "@/lib/i18n/errors";

/** Publishing was refused for a reason the person can be told. */
export class PublishRefused extends UserError {}

/**
 * Publishes the report's current Markdown and numbers, or a free page's current version, to its short link, as `userId`. Creating the link needs 可管理;
 * an editor may publish a new version to a link that is already live. A password or expiry already set on the link
 * is kept unless `settings` changes it, and only 可管理 may change it (linkSettings). Runs with the deck row locked and re-read, so it cannot interleave with saving a turn.
 * As a function `settings` gets the link as it is under that lock, or null before there is one, and is asked only for someone who may change it.
 * `shown` (publishMark) says which slides and numbers the person saw as they pressed the button; others are not published.
 * `outcome`: "new" when readers get a new version or a link that was not live, "updated" when the version stays and
 * what they see with it changed (a free page's title, the slides' other languages), "same" when only settings were saved.
 * `outdated`: the languages whose translation is of another text than the one published.
 */
export async function publishReportAs(userId: string, org: typeof orgs.$inferSelect, deck: typeof decks.$inferSelect, settings: PublishSettings | ((link: typeof publications.$inferSelect | null) => Promise<PublishSettings>) = {}, shown?: string) {
  const access = await accessFor(userId, org.id, deck);
  return withTransaction(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh) throw new PublishRefused(deck.kind === "page" ? msg("page.missing") : msg("slides.missing"));
    // a free page's content is its current version; its markdown stays empty
    if (fresh.kind === "page" ? !fresh.currentVersionId : !fresh.markdown.trim()) throw new PublishRefused(msg("content.none"));
    if (shown !== undefined && fresh.kind !== "page" && publishMark(fresh.markdown, await loadDeckData(fresh.id, tx)) !== shown) throw new PublishRefused(msg("slides.changed"));
    const [row] = await tx.select({ link: publications, html: deckVersions.html, slideTitles: deckVersions.slideTitles })
      .from(publications).innerJoin(deckVersions, eq(deckVersions.id, publications.versionId)).where(eq(publications.deckId, deck.id)).limit(1);
    const link = row?.link;
    const live = !!link && !link.revokedAt;
    const problem = publishProblem(access.level, live, access);
    if (problem) throw new PublishRefused(problem);
    const before = live ? await beside(link.id, tx) : null;
    const chosen = typeof settings !== "function" ? settings : access.level === "manage" ? await settings(link ?? null) : {};
    const pub = await publishDeck(fresh, org, userId, linkSettings(access.level, chosen), tx);
    const now = await beside(pub.id, tx);
    const translations = fresh.kind === "page" ? [] : await tx.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, fresh.id), ne(deckTranslations.lang, contentLang(slidesText(fresh.markdown), fresh.lang))));
    const outdated = outdatedLangs(translations, fresh.markdown, [...now.keys()]);
    if (!live || link.versionId !== pub.versionId) return { pub, outdated, outcome: "new" as const };
    const companyNow = senderOf(org) ?? "Allpage";
    const metaChanged = fresh.kind === "page" && (
      publishedTitle({ kind: fresh.kind, html: row.html, slideTitles: row.slideTitles }, fresh.title) !== fresh.title
      || publishedCompany({ kind: fresh.kind, html: row.html, slideTitles: row.slideTitles }, companyNow) !== companyNow
    );
    return { pub, outdated, outcome: metaChanged || !isDeepStrictEqual(before, now) ? "updated" as const : "same" as const };
  });
}

/**
 * Saves the settings of a live link, as `userId`, under the same lock as publishing. Nothing is published: readers keep
 * the version they have. `settings` gets the link as it is under that lock.
 */
export async function saveLinkAs(userId: string, org: typeof orgs.$inferSelect, deck: typeof decks.$inferSelect, settings: (link: typeof publications.$inferSelect) => Promise<PublishSettings>) {
  const access = await accessFor(userId, org.id, deck);
  return withTransaction(async (tx) => {
    await tx.select({ id: decks.id }).from(decks).where(eq(decks.id, deck.id)).for("update");
    const [link] = await tx.select().from(publications).where(eq(publications.deckId, deck.id)).limit(1);
    if (!link || link.revokedAt) throw new PublishRefused(msg("link.revoked"));
    const problem = access.level === "manage" ? publishProblem(access.level, true, access) : msg("forbidden");
    if (problem) throw new PublishRefused(problem);
    return updateLinkSettings(link.id, await settings(link), tx);
  });
}

/** The other languages a link serves beside its version, as readers get them. */
async function beside(publicationId: string, exec: DbExecutor): Promise<Map<string, string>> {
  const rows = await exec.select({ lang: publicationLangs.lang, html: publicationLangs.html }).from(publicationLangs).where(eq(publicationLangs.publicationId, publicationId));
  return new Map(rows.map((r) => [r.lang, publicHtml(r.html, null)]));
}
