// How the last AI turn on a page ended, read back from the run log: why it failed.
import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckMessages, generations } from "@/lib/db/schema";
import type { Message } from "@/lib/i18n/errors";
import type { DeckKind } from "@/lib/kinds";

/** The run-log kind of a page's AI turns. */
export const logKind = (kind: DeckKind) => (kind === "page" ? "page" : "report"); // kind-audit:ok

/** `error` is why the turn failed; null when it did not, or nothing was recorded. */
export type LastRun = { error: Message | null };

/** The outcome of the turn that began with the page's last user message. Everyone who opens the page reads the same, on any device. */
export async function lastRun(deck: { id: string; kind: DeckKind }): Promise<LastRun> {
  const [asked] = await db.select({ createdAt: deckMessages.createdAt }).from(deckMessages)
    .where(and(eq(deckMessages.deckId, deck.id), eq(deckMessages.role, "user"))).orderBy(desc(deckMessages.createdAt)).limit(1);
  if (!asked) return { error: null };
  const [run] = await db.select({ status: generations.status, error: generations.error }).from(generations)
    .where(and(eq(generations.deckId, deck.id), eq(generations.kind, logKind(deck.kind)), gte(generations.createdAt, asked.createdAt)))
    .orderBy(desc(generations.createdAt)).limit(1);
  return { error: run?.status === "failed" ? run.error : null };
}
