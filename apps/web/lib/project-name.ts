// The one place that writes the name of an existing project. A name a person gave stays; one given automatically follows
// the project's own title: the cover of slides, the <title> of a free page.
import { revalidatePath } from "next/cache";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { autoTitles, deckMessages, decks } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { followTitle } from "@/lib/first-turn";

type Named = Pick<typeof decks.$inferSelect, "id" | "title">;

let migrated = false;
/** Whether the table is there. Until its migration has run every name counts as a person's: none changes on its own, and nothing fails. */
async function hasTable(tx: Tx): Promise<boolean> {
  if (!migrated) {
    const { rows } = await tx.execute<{ found: boolean }>(sql`select to_regclass('auto_titles') is not null as found`);
    migrated = rows[0].found;
  }
  return migrated;
}

/** Records that nobody chose the name the project has. */
export async function markAutoNamed(tx: Tx, { id, title }: Named): Promise<void> {
  if (await hasTable(tx)) await tx.insert(autoTitles).values({ deckId: id, title }).onConflictDoUpdate({ target: autoTitles.deckId, set: { title } });
}

/** Gives the project the name a person chose, also when it is the one it has. */
export async function nameByPerson(tx: Tx, id: string, title: string): Promise<void> {
  await tx.update(decks).set({ title }).where(eq(decks.id, id));
  if (await hasTable(tx)) await tx.delete(autoTitles).where(eq(autoTitles.deckId, id));
}

/**
 * Renames a project nobody named after its own title (null: it has none). One asked for in its conversation, for the whole
 * project or its cover, is kept once the project has it: a title asked for on another slide is that slide's.
 * Returns the name it has then. `deck` must have been read under a row lock in `tx`: a person's new name waits for it or is in it.
 */
export async function followOwnTitle(tx: Tx, deck: Named, own: string | null): Promise<string> {
  if (!(await hasTable(tx))) return deck.title;
  const [auto] = await tx.select({ title: autoTitles.title }).from(autoTitles).where(and(eq(autoTitles.deckId, deck.id), eq(autoTitles.title, deck.title)));
  if (!auto) return deck.title;
  const said = await tx.select({ content: deckMessages.content }).from(deckMessages)
    .where(and(eq(deckMessages.deckId, deck.id), eq(deckMessages.role, "user"), or(isNull(deckMessages.slideIndex), eq(deckMessages.slideIndex, 0)))).orderBy(deckMessages.createdAt);
  const title = followTitle(deck.title, own, said.map((s) => s.content));
  if (title !== deck.title) {
    await tx.update(decks).set({ title }).where(eq(decks.id, deck.id));
    await markAutoNamed(tx, { id: deck.id, title });
  }
  return title;
}

/** Shows a new name on the home page. The rename is committed: a refresh that fails must not report the save as failed. */
export function showNewName(): void {
  try { revalidatePath("/home"); } catch (e) { logFailure("revalidate after page rename", e); }
}
