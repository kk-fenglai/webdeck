import { and, eq, ne, sql } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/lib/db";
import { decks, deckSources, generations, knowledgeFiles, pageImages } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { deleteObject } from "@/lib/storage";
import { GENERATION_START } from "@/lib/connector/limits";

/**
 * An upload that no project uses, leaving `besides` out of account; null for one that is used, and for a knowledge base
 * file. It is locked, so that no project can take it up or let go of it before the transaction ends.
 */
export async function unusedUpload(tx: Tx, fileId: string, besides?: string): Promise<{ key: string | null } | null> {
  const [file] = await tx.select({ key: knowledgeFiles.storageKey }).from(knowledgeFiles)
    .where(and(eq(knowledgeFiles.id, fileId), eq(knowledgeFiles.purpose, "report"))).for("update"); // kind-audit:ok
  if (!file) return null;
  const [used] = await tx.select({ deckId: deckSources.deckId }).from(deckSources)
    .where(and(eq(deckSources.fileId, fileId), besides === undefined ? undefined : ne(deckSources.deckId, besides))).limit(1);
  return used ? null : file;
}

/**
 * Deletes the uploads among these files that no project uses any more, and returns where they are stored. Knowledge base
 * files stay. Each is locked in turn, always in the order of the ids: two projects that share files can be deleted at once.
 */
export async function dropUnused(tx: Tx, fileIds: string[]): Promise<string[]> {
  const keys: string[] = [];
  for (const id of [...fileIds].sort()) {
    const file = await unusedUpload(tx, id);
    if (!file) continue;
    await tx.delete(knowledgeFiles).where(eq(knowledgeFiles.id, id));
    if (file.key) keys.push(file.key);
  }
  return keys;
}

const AT_ONCE = 10;
/** How long the person waits at most, however many files there are. */
const ALL_MS = 60_000;

/**
 * Deletes stored objects once their rows are gone, best effort: an orphaned object is not a failed delete. It ends early when
 * one was waited for in vain and the store answered for no other meanwhile; one that hangs alone does not keep the rest.
 */
export async function deleteStored(of: { deck: string } | { file: string }, keys: string[]): Promise<void> {
  const left = [...keys], stop = new AbortController(), limit = AbortSignal.any([stop.signal, AbortSignal.timeout(ALL_MS)]);
  let answers = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let key = left.pop(); key !== undefined; key = left.pop()) {
      const before = answers;
      try {
        await deleteObject(key, limit);
        answers++;
      } catch (e) {
        if ((e as Error).name !== "TimeoutError") answers++;
        else if (answers === before) stop.abort(e);
        // the end of an upload's key is its file name
        logFailure("delete stored file", e, { ...of, key: key.split("/").slice(0, 2).join("/") });
      }
    }
  }));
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
  await deleteStored({ deck: deckId }, orphaned);
}
