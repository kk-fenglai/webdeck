import { and, eq, gte, sql } from "drizzle-orm";
import { forgetMaterial } from "@/lib/connector/generation";
import { withTransaction } from "@/lib/db";
import { deckMessages, decks, deckSources, knowledgeFiles } from "@/lib/db/schema";
import { lockState } from "@/lib/pages/lock";
import { deleteStored, dropUnused, unusedUpload } from "./delete";
import { forgetInternal } from "./internal-choice";
import { shownFrom } from "./removed";
import { isRunning } from "./running";
import { loadDeckData } from "./store";

/** `written`: the AI wrote while it had the file, so the page may hold words of it. `pages` and `values`: where its figures are shown, for slides. `deleted`: the file itself is gone for good. */
export type Removed = { written: boolean; pages: number[]; values: string[]; deleted: boolean };
/** Nothing was removed: this is what would become of the file, and the person has not agreed to it. */
export type ToConfirm = { deletes: boolean };

/**
 * Takes a file out of a project's sources, so that no AI is given anything of it again. What is written stays. An upload
 * no other project uses is deleted; a knowledge base file never is. `told` is what the person who agreed was told: that
 * the file is deleted, or that it is not. Unless it is so, nothing changes and the answer is what they have to agree to.
 * "busy" while the AI is writing, which has read the file already. Nothing to remove is not an error: someone else may
 * have done it.
 */
export async function removeFile(deckId: string, fileId: string, told: boolean | null): Promise<Removed | ToConfirm | "busy"> {
  const { removed, keys } = await withTransaction(async (tx): Promise<{ removed: Removed | ToConfirm | "busy"; keys: string[] }> => {
    // A turn takes the page by updating this row, and reads its sources after that: it comes before this or finds the file gone.
    const [deck] = await tx.select().from(decks).where(eq(decks.id, deckId)).for("update");
    if (deck && (isRunning(deckId) || lockState(deck, "", new Date()) !== "free")) return { removed: "busy", keys: [] };
    const link = and(eq(deckSources.deckId, deckId), eq(deckSources.fileId, fileId));
    const [file] = await tx.select({ id: knowledgeFiles.id, name: knowledgeFiles.name, url: knowledgeFiles.sourceUrl }).from(deckSources)
      .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(link);
    if (!deck || !file) return { removed: { written: false, pages: [], values: [], deleted: false }, keys: [] };
    const deletes = (await unusedUpload(tx, fileId, deckId)) !== null;
    if (told !== deletes) return { removed: { deletes }, keys: [] };

    const since = sql`(select ${deckSources.addedAt} from ${deckSources} where ${link})`;
    const shown = shownFrom(deck.markdown, await loadDeckData(deckId, tx), fileId);
    const replies = await tx.update(deckMessages).set({ attachments: sql`${deckMessages.attachments} || to_jsonb(${fileId}::text)` })
      .where(and(eq(deckMessages.deckId, deckId), eq(deckMessages.role, "assistant"), gte(deckMessages.createdAt, since))).returning({ id: deckMessages.id });
    await forgetMaterial(tx, deckId, file, since);
    await forgetInternal(deckId, tx, fileId);
    await tx.delete(deckSources).where(link);
    const hasContent = !!deck.markdown.trim() || deck.currentVersionId !== null;
    return { removed: { written: hasContent && (replies.length > 0 || shown.pages.length > 0), ...shown, deleted: deletes }, keys: deletes ? await dropUnused(tx, [fileId]) : [] };
  });
  await deleteStored({ deck: deckId }, keys);
  return removed;
}
