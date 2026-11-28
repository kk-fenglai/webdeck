// One AI turn on a web page or report, from the stored user message to the saved version. The studio's chat route
// streams its events to the browser; the connector runs it with nobody listening.
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import type { DeckChart, DeckData, DeckValue } from "@webdeck/deck";
import { db } from "@/lib/db";
import { decks, type orgs } from "@/lib/db/schema";
import { streamReport } from "@/lib/ai/report";
import { describeAiError, logRun } from "@/lib/ai/client";
import { titleFromFirstDraft } from "@/lib/first-turn";
import { markRunning } from "./running";
import type { SourceFile } from "./sources";
import { saveTurn } from "./store";
import { ReportStreamParser, type ReportEvent } from "./stream";
import { completedTurns } from "./turn";

const HISTORY_TURNS = 10;
/** The longest instruction one turn takes. */
export const MAX_MESSAGE = 4000;

export type TurnEvent = Exclude<ReportEvent, { type: "error" }>;
export type TurnOutcome =
  | ({ status: "saved" } & Awaited<ReturnType<typeof saveTurn>>)
  | { status: "failed"; message: string }
  /** The signal fired: nothing was saved and nobody is waiting for an answer. */
  | { status: "aborted" };

/**
 * Writes one turn: streams the model, checks and saves what it wrote as a new version with the assistant's reply,
 * and names a page after its first draft. Nothing is saved when the model fails or the signal fires; the user
 * message then stays without a reply, which is how a failed turn is recognised, and the reason is in the run log.
 */
export async function runTurn(o: {
  deck: typeof decks.$inferSelect; org: typeof orgs.$inferSelect; userId: string;
  message: string; slideIndex: number | null;
  /** The page's own Markdown split into slides, when one slide is being changed. */
  slides: string[];
  /** A web page, where the content decides the structure, rather than a report written to be presented aloud. */
  page: boolean;
  /** The conversation before this turn's user message. */
  stored: { role: "user" | "assistant"; content: string }[];
  data: DeckData; sources: SourceFile[];
  signal?: AbortSignal; onEvent?: (ev: TurnEvent) => void;
}): Promise<TurnOutcome> {
  const { deck, org, userId, message, slideIndex, signal } = o;
  const release = markRunning(deck.id);
  const logFailure = (error: string, stage: string) =>
    logRun({ orgId: org.id, deckId: deck.id, userId, kind: "report", input: { slide: slideIndex, instruction: message, stage }, durationMs: 0, status: "failed", error });
  const parser = new ReportStreamParser();
  const newSlides: string[] = [];
  const values: DeckValue[] = [];
  const charts: DeckChart[] = [];
  const rejected: { key: string; reason: string }[] = [];
  let reply = "";
  let failed: string | null = null;

  // Takes in parsed events; returns false when the parser reported an error.
  const forward = (events: ReportEvent[]) => {
    for (const ev of events) {
      if (ev.type === "error") { failed = ev.message; return false; }
      if (ev.type === "data") { values.push(...ev.values); charts.push(...ev.charts); rejected.push(...ev.rejected); o.onEvent?.(ev); }
      else if (ev.type === "slide") { newSlides.push(ev.markdown); o.onEvent?.({ ...ev, index: slideIndex === null ? ev.index : slideIndex + ev.index }); }
      else { reply = ev.text; o.onEvent?.(ev); }
    }
    return true;
  };

  try {
    const chunks = streamReport({
      orgId: org.id, deckId: deck.id, userId, theme: deck.theme, lang: deck.lang, page: o.page,
      history: completedTurns(o.stored, HISTORY_TURNS),
      instruction: message, markdown: slideIndex === null ? deck.markdown : o.slides[slideIndex], data: o.data,
      slideIndex, sources: o.sources, signal,
    });
    // When the model throws, streamReport logs the run as failed with the reason. When the parser rejects the
    // output, streamReport only knows its stream was dropped, so the parser's reason is logged below.
    let runLogged = false;
    try {
      for await (const chunk of chunks) {
        if (signal?.aborted || !forward(parser.push(chunk))) break;
      }
    } catch (e) {
      runLogged = true;
      failed = describeAiError(e);
    }
    if (signal?.aborted) return { status: "aborted" };
    if (!failed) forward(parser.end());
    if (failed) {
      if (!runLogged) await logFailure(failed, "parse");
      return { status: "failed", message: failed };
    }
    try {
      const saved = await saveTurn({ deck, org, userId, instruction: message, slideIndex, slides: newSlides, values, charts, reply, rejected,
        userText: [...o.stored.filter((s) => s.role === "user").map((s) => s.content), message].join("\n"),
      });
      const title = deck.markdown.trim() ? null : titleFromFirstDraft(deck.title, message, saved.markdown);
      if (title) {
        await db.update(decks).set({ title }).where(eq(decks.id, deck.id));
        revalidatePath("/home");
      }
      return { status: "saved", ...saved };
    } catch (e) {
      const msg = (e as Error).message || "保存失败";
      await logFailure(msg, "save");
      return { status: "failed", message: `没有保存：${msg}` };
    }
  } finally {
    release();
  }
}
