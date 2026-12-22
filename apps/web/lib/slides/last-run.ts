// How the last AI turn on a page ended, read back from the run log: why it failed, or that only a part was written.
import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/lib/db";
import { deckMessages, generations } from "@/lib/db/schema";
import type { Message } from "@/lib/i18n/errors";
import type { DeckKind } from "@/lib/kinds";
import { reportSlides } from "./turn";

/** The stage of the run-log row that says a new page was saved in part. */
export const PARTIAL = "partial";

/** The run-log kind of a page's AI turns. */
export const logKind = (kind: DeckKind) => (kind === "page" ? "page" : "report"); // kind-audit:ok

export type LastRun = {
  /** Why the turn failed; null when it did not, or nothing was recorded. */
  error: Message | null;
  /** Set when the page has only its first slides: the instruction they were written for, which a further turn goes on with. */
  unfinished: { instruction: string } | null;
};

/**
 * The outcome of the turn that began with the page's last user message. A further turn that did not get anywhere leaves
 * the page as unfinished as it was; once the page has more slides than were written then, someone finished it. Everyone who opens the page reads the same, on any device.
 */
export async function lastRun(deck: { id: string; kind: DeckKind; markdown: string }): Promise<LastRun> {
  const none: LastRun = { error: null, unfinished: null };
  const [asked] = await db.select({ createdAt: deckMessages.createdAt }).from(deckMessages)
    .where(and(eq(deckMessages.deckId, deck.id), eq(deckMessages.role, "user"))).orderBy(desc(deckMessages.createdAt)).limit(1);
  if (!asked) return none;
  const [run] = await db.select({ input: generations.input, status: generations.status, error: generations.error }).from(generations)
    .where(and(eq(generations.deckId, deck.id), eq(generations.kind, logKind(deck.kind)), gte(generations.createdAt, asked.createdAt)))
    .orderBy(desc(generations.createdAt)).limit(1);
  if (run?.status !== "failed") return none;
  const { stage, resume, instruction, slides } = run.input;
  const inPart = (stage === PARTIAL || resume === true) && typeof slides === "number" && reportSlides(deck.markdown).length <= slides;
  return { error: run.error, unfinished: inPart && typeof instruction === "string" ? { instruction } : null };
}
