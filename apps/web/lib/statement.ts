// The ledger as its owner reads it: every entry with the page it was for, as long as they may open that page.
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/lib/db";
import { balances, deckMessages, decks, ledger } from "@/lib/db/schema";
import type { Work } from "@/lib/receipt";
import type { TakenBack } from "@/lib/topup";
import { levelsFor } from "@/lib/slides/permissions";

const PAGE = 50;
export type Entry = {
  id: number; at: Date; kind: typeof ledger.$inferSelect.kind; micros: number; balanceAfter: number;
  work: Work | null;
  /** why it changed what a payment had added, when it did; null for one made by hand */
  takenBack: TakenBack | null;
  /** null when the page was deleted or this person may not open it any more */
  page: { title: string; href: string } | null;
};

/** One person's entries, newest first; `before` is the id of the last one already seen. `more`: there are earlier ones. */
export async function statement(userId: string, before: number | null = null): Promise<{ entries: Entry[]; more: boolean }> {
  const rows = await db.select({ entry: ledger, work: deckMessages.work, deckId: deckMessages.deckId }).from(ledger)
    .innerJoin(balances, eq(balances.id, ledger.balanceId))
    .leftJoin(deckMessages, and(eq(deckMessages.id, ledger.ref), inArray(ledger.kind, ["charge", "refund"])))
    .where(and(eq(balances.userId, userId), before === null ? undefined : lt(ledger.id, before)))
    .orderBy(desc(ledger.id)).limit(PAGE + 1);
  const ids = [...new Set(rows.flatMap((r) => r.deckId ?? []))];
  const found = ids.length ? await db.select().from(decks).where(inArray(decks.id, ids)) : [];
  const levels = await Promise.all([...new Set(found.map((d) => d.orgId))].map((orgId) => levelsFor(userId, orgId, found.filter((d) => d.orgId === orgId))));
  const open = new Map(found.filter((d) => levels.some((l) => l.get(d.id))).map((d) => [d.id, { title: d.title, href: `/${d.kind === "page" ? "pages" : "slides"}/${d.id}` }]));
  return {
    entries: rows.slice(0, PAGE).map(({ entry: e, work, deckId }) => ({ id: e.id, at: e.createdAt, kind: e.kind, micros: e.micros, balanceAfter: e.balanceAfter, work, takenBack: e.kind === "adjustment" && e.ref ? (e.reason as TakenBack) : null, page: (deckId && open.get(deckId)) || null })),
    more: rows.length > PAGE,
  };
}
