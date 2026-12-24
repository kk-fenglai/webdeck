// The versions of slides and free pages as the studios list them.
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckVersions, publications } from "@/lib/db/schema";
import type { DeckKind } from "@/lib/kinds";
import type { VersionRow } from "./version-list";

const AT_ONCE = 30;

/**
 * Whether the version is on record as published. The link's own version is, open or not. For earlier ones: publishing
 * slides made the version and wrote so into its page (wasPublished), and a free page's version got the title it was
 * published under as its second one. Free pages published before that was recorded are not known.
 */
const published = (kind: DeckKind) => sql<boolean>`${publications.id} is not null or ${kind === "page"
  ? sql`jsonb_array_length(${deckVersions.slideTitles}) > 1`
  : sql`case when ${deckVersions.note} = 'publish' then position('<script type="application/json" id="webdeck-data">' in split_part(${deckVersions.html}, '</head>', 1)) > 0 else false end`}`;

/** The newest versions, newest first, or with `before` the ones right before that version. They go to the browser of whoever may view, so with nothing the list does not show. */
export async function listVersions(deck: { id: string; kind: DeckKind }, before?: number): Promise<VersionRow[]> {
  const rows = await db.select({ id: deckVersions.id, version: deckVersions.version, note: deckVersions.note, createdAt: deckVersions.createdAt, published: published(deck.kind) })
    .from(deckVersions).leftJoin(publications, eq(publications.versionId, deckVersions.id))
    .where(and(eq(deckVersions.deckId, deck.id), before === undefined ? undefined : lt(deckVersions.version, before)))
    .orderBy(desc(deckVersions.version)).limit(AT_ONCE);
  return rows.map((v): VersionRow => ({ id: v.id, version: v.version, note: v.note ?? "", at: v.createdAt.toISOString(), published: v.published }));
}
