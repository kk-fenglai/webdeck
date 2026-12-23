import { and, eq, sql } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/lib/db";
import { decks, deckSources, generations, knowledgeFiles, pageImages } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { deleteObject } from "@/lib/storage";
import { GENERATION_START } from "@/lib/connector/limits";

/** Deletes the uploads among these files that no project uses any more, and returns where they are stored. Knowledge base files stay. */
export async function dropUnused(tx: Tx, fileIds: string[]): Promise<string[]> {
  const keys: string[] = [];
  for (const id of fileIds) {
    // locked, so no project can take the file up between the look and the deletion
    const [file] = await tx.select({ key: knowledgeFiles.storageKey }).from(knowledgeFiles)
      .where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.purpose, "report"))).for("update"); // kind-audit:ok
    if (!file) continue;
    const [stillUsed] = await tx.select({ deckId: deckSources.deckId }).from(deckSources).where(eq(deckSources.fileId, id)).limit(1);
    if (stillUsed) continue;
    await tx.delete(knowledgeFiles).where(eq(knowledgeFiles.id, id));
    if (file.key) keys.push(file.key);
  }
  return keys;
}

/** Deletes stored objects once their rows are gone, best effort: an orphaned object is not a failed delete. */
export async function deleteStored(deckId: string, keys: string[]): Promise<void> {
  for (const key of keys) {
    try {
      await deleteObject(key);
    } catch (e) {
      // the end of an upload's key is its file name
      logFailure("delete stored file", e, { deck: deckId, key: key.split("/").slice(0, 2).join("/") });
    }
  }
}

/**
 * Deletes a report or free page. Versions, values, charts, messages, permissions, page images and the publication go
 * with it (foreign-key cascade); report files no other deck uses are removed too, and so are the generate_page requests logged for it. DB deletes are atomic; storage
 * objects (those files and the page's images) go after commit.
 */
export async function deleteSpaceDeck(orgId: string, deckId: string): Promise<void> {
  const [files, images] = await Promise.all([
    db.select({ id: deckSources.fileId }).from(deckSources).where(eq(deckSources.deckId, deckId)),
    db.select({ key: pageImages.key }).from(pageImages).where(eq(pageImages.deckId, deckId)),
  ]);
  const orphaned = await withTransaction(async (tx) => {
    await tx.delete(decks).where(and(eq(decks.id, deckId), eq(decks.orgId, orgId)));
    // the connector logs each generate_page request, text included, against the page; it goes with the page
    await tx.delete(generations).where(and(eq(generations.deckId, deckId), eq(generations.orgId, orgId), sql`${generations.input}->>'stage' = ${GENERATION_START}`));
    return [...images.map((i) => i.key), ...(await dropUnused(tx, files.map((f) => f.id)))];
  });
  await deleteStored(deckId, orphaned);
}
