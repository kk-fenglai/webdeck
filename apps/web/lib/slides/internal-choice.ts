// Whether a project gives the internal columns of an attached spreadsheet to the AI. By default it does not.
//
// The choice belongs to a project and a file, and deck_sources has no field for it. Until it has one, the file's `error`
// holds it, as "source.internalFor" with the ids of the projects that include them: a file that was read has no error, and
// nothing shows the error of an attached file unless its status is "failed". Everything that reads or writes the choice is
// here, so a field of its own means changing this file alone.
import { and, eq, exists, isNull, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/lib/db";
import { deckSources, knowledgeFiles } from "@/lib/db/schema";
import type { Message } from "@/lib/i18n/errors";
import type { DbExecutor } from "@/lib/publish";
import { internalNames } from "./withheld";

/** What a spreadsheet has that looks internal, by name, and whether this project gives it to the AI. */
export type InternalColumns = { columns: string[]; included: boolean };

export const includesInternal = (error: Message | null, deckId: string): boolean => error?.code === "source.internalFor" && error.params.decks.includes(deckId);

const stored = knowledgeFiles.error;
const isChoice = sql`${stored} ~ '^[{]"code": ?"source[.]internalFor"'`;
/** The projects in the stored choice other than this one. The case keeps a real error, which may be no JSON, from being cast. */
const others = (deckId: string) => sql`(coalesce(case when ${isChoice} then ${stored}::jsonb #> '{params,decks}' end, '[]'::jsonb) - ${deckId}::text)`;
const choice = (decks: ReturnType<typeof sql>) => sql`jsonb_build_object('code', 'source.internalFor', 'params', jsonb_build_object('decks', ${decks}))::text`;
const linked = (deckId: string) => exists(db.select({ one: sql`1` }).from(deckSources).where(and(eq(deckSources.deckId, deckId), eq(deckSources.fileId, knowledgeFiles.id))));
const without = (deckId: string) => sql`case when ${others(deckId)} = '[]'::jsonb then null else ${choice(others(deckId))} end`;

/**
 * Records the choice of one project, in one statement, so two projects that share the file cannot undo each other's.
 * False when it could not be recorded: the file is not attached to the project, or has a real error, which stays.
 */
export async function chooseInternal(deckId: string, fileId: string, include: boolean, exec: DbExecutor = db): Promise<boolean> {
  // as Tx: every driver can return chosen columns, but the types of all of them together only allow the whole row, sheets included
  const rows = await (exec as Tx).update(knowledgeFiles)
    .set({ error: include ? sql`${choice(sql`${others(deckId)} || to_jsonb(${deckId}::text)`)}` : without(deckId) })
    .where(and(eq(knowledgeFiles.id, fileId), linked(deckId), or(isNull(stored), isChoice)))
    .returning({ id: knowledgeFiles.id });
  return rows.length > 0;
}

/** Back to the default for every file of a project, when it moves to where other people work on it, or for the one that is being removed. */
export async function forgetInternal(deckId: string, exec: DbExecutor = db, fileId?: string): Promise<void> {
  await exec.update(knowledgeFiles).set({ error: without(deckId) }).where(and(linked(deckId), isChoice, fileId === undefined ? undefined : eq(knowledgeFiles.id, fileId)));
}

/** The attached spreadsheets of a project that have internal columns, by file id, in the order they were added. */
export async function internalColumnsOf(deckId: string): Promise<Record<string, InternalColumns>> {
  const rows = await db.select({ id: knowledgeFiles.id, sheets: knowledgeFiles.sheets, error: stored }).from(deckSources)
    .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deckId)).orderBy(deckSources.addedAt);
  return Object.fromEntries(rows.flatMap((r) => {
    const columns = internalNames(r.sheets);
    return columns.length ? [[r.id, { columns, included: includesInternal(r.error, deckId) }]] : [];
  }));
}
