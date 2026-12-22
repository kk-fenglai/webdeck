import { and, eq, sql } from "drizzle-orm";
import { db, withTransaction } from "@/lib/db";
import { decks, deckSources, generations, knowledgeFiles, pageImages } from "@/lib/db/schema";
import { failureLog } from "@/lib/errors";
import { deleteObject } from "@/lib/storage";
import { GENERATION_START } from "@/lib/connector/limits";

/**
 * Deletes a report or free page. Versions, values, charts, messages, permissions, page images and the publication go
 * with it (foreign-key cascade); report files no other deck uses are removed too, and so are the generate_page requests logged for it. DB deletes are atomic; storage
 * objects (those files and the page's images) go after commit, best effort: an orphaned object is not a failed delete.
 */
export async function deleteSpaceDeck(orgId: string, deckId: string): Promise<void> {
  const [files, images] = await Promise.all([
    db.select({ id: knowledgeFiles.id, storageKey: knowledgeFiles.storageKey }).from(deckSources)
      .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId))
      .where(and(eq(deckSources.deckId, deckId), eq(knowledgeFiles.purpose, "report"))), // kind-audit:ok
    db.select({ key: pageImages.key }).from(pageImages).where(eq(pageImages.deckId, deckId)),
  ]);
  const orphaned = await withTransaction(async (tx) => {
    await tx.delete(decks).where(and(eq(decks.id, deckId), eq(decks.orgId, orgId)));
    // the connector logs each generate_page request, text included, against the page; it goes with the page
    await tx.delete(generations).where(and(eq(generations.deckId, deckId), eq(generations.orgId, orgId), sql`${generations.input}->>'stage' = ${GENERATION_START}`));
    const keys = images.map((i) => i.key);
    for (const f of files) {
      const [stillUsed] = await tx.select({ deckId: deckSources.deckId }).from(deckSources).where(eq(deckSources.fileId, f.id)).limit(1);
      if (stillUsed) continue;
      await tx.delete(knowledgeFiles).where(eq(knowledgeFiles.id, f.id));
      if (f.storageKey) keys.push(f.storageKey);
    }
    return keys;
  });
  for (const key of orphaned) {
    try {
      await deleteObject(key);
    } catch (e) {
      // the end of an upload's key is its file name
      console.error("[webdeck] delete stored file", failureLog(e, { deck: deckId, key: key.split("/").slice(0, 2).join("/") }));
    }
  }
}
