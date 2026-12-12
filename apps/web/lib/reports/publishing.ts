import { eq } from "drizzle-orm";
import { withTransaction } from "@/lib/db";
import { decks, publications, type orgs } from "@/lib/db/schema";
import { publishDeck, type PublishSettings } from "@/lib/publish";
import { accessFor } from "@/lib/reports/permissions";
import { linkSettings, publishProblem } from "@/lib/reports/sharing";

/** Publishing was refused for a reason the person can be told as it is. */
export class PublishRefused extends Error {}

/**
 * Publishes the report's current Markdown and numbers, or a free page's current version, to its short link, as `userId`. Creating the link needs 可管理;
 * an editor may publish a new version to a link that is already live. A password or expiry already set on the link
 * is kept unless `settings` changes it, and only 可管理 may change it (linkSettings). Runs with the deck row locked and re-read, so it cannot interleave with saving a turn.
 */
export async function publishReportAs(userId: string, org: typeof orgs.$inferSelect, deck: typeof decks.$inferSelect, settings: PublishSettings = {}) {
  const access = await accessFor(userId, org.id, deck);
  return withTransaction(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh) throw new PublishRefused(deck.kind === "page" ? "页面不存在" : "汇报不存在");
    // a free page's content is its current version; its markdown stays empty
    if (fresh.kind === "page" ? !fresh.currentVersionId : !fresh.markdown.trim()) throw new PublishRefused("还没有内容");
    const [link] = await tx.select({ revokedAt: publications.revokedAt }).from(publications).where(eq(publications.deckId, deck.id)).limit(1);
    const problem = publishProblem(access.level, !!link && !link.revokedAt, access);
    if (problem) throw new PublishRefused(problem);
    return publishDeck(fresh, org, userId, linkSettings(access.level, settings), tx);
  });
}
