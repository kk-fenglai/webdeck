// The one place that writes a deck's Markdown. Whoever writes says which Markdown they changed, and the database compares
// it in the same statement: a draft that moved on since then is left alone.
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { DeckData } from "@webdeck/deck";
import type { DbExecutor } from "@/lib/publish";
import { decks, deckVersions } from "@/lib/db/schema";
import { notHeld } from "@/lib/pages/lock";

const digest = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Which Markdown someone saw. A new name, theme or publication leaves it as it is, unlike updatedAt. */
export const markOf = digest;

const byKey = <T>(items: Record<string, T>) => Object.keys(items).sort().map((key) => [key, items[key]]);
/** Which slides and numbers the publish dialog showed. */
export const publishMark = (markdown: string, data: DeckData) => digest(JSON.stringify([markdown, byKey(data.values), byKey(data.charts)]));

type DraftSet = Partial<Omit<typeof decks.$inferInsert, "markdown" | "title">> & { markdown: string; title?: unknown };

/**
 * Replaces the draft that `base` marks. False, with nothing written, when the draft is another one by now or, with
 * `unlessHeld`, while an AI turn holds the page.
 */
export async function writeDraft(exec: DbExecutor, deckId: string, base: string, set: DraftSet, { unlessHeld = false } = {}): Promise<boolean> {
  const rows = await exec.update(decks).set(set as Partial<typeof decks.$inferInsert>)
    .where(and(eq(decks.id, deckId), sql`encode(sha256(convert_to(${decks.markdown}, 'UTF8')), 'hex') = ${base}`, unlessHeld ? notHeld(new Date()) : undefined))
    .returning();
  return rows.length > 0;
}

/** Notes of the versions kept so that nothing anyone wrote is lost; the version list says them in words. */
export type KeptNote = "kept:ai" | "kept:theirs" | "kept:mine" | ReplacedNote;
/** What took the place of the draft that was kept: the AI (Claude through the connector too), or an earlier version. */
export type ReplacedNote = "kept:before-ai" | "kept:before-restore";

/** The number the deck's next version takes. The deck row must be locked, so no two take the same. */
export async function nextVersion(exec: DbExecutor, deckId: string): Promise<number> {
  const [last] = await exec.select({ version: deckVersions.version }).from(deckVersions).where(eq(deckVersions.deckId, deckId)).orderBy(desc(deckVersions.version)).limit(1);
  return (last?.version ?? 0) + 1;
}
