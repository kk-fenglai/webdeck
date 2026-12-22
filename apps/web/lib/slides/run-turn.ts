// One AI turn on a web page or report, from the stored user message to the saved version. The studio's chat route
// streams its events to the browser; the connector runs it with nobody listening.
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import type { DeckData } from "@webdeck/deck";
import { db } from "@/lib/db";
import { decks, type orgs } from "@/lib/db/schema";
import { streamReport } from "@/lib/ai/slides";
import { authorOf } from "@/lib/author";
import { describeSaveError, logFailure, type At } from "@/lib/errors";
import { AiStalled, AiTimeout, describeAiError, logRun, newTrace, traceAt, traceInput, type Pause } from "@/lib/ai/client";
import { addedTextLang } from "@/lib/ai/reply-language";
import { TURN_BUDGET_MS, turnClock, turnTime, type TurnClock } from "@/lib/ai/turn-time";
import { langCode } from "@/lib/content-lang";
import { translate, type Lang } from "@/lib/i18n/core";
import { nextTitle } from "@/lib/first-turn";
import { NO_CARDS } from "@/lib/knowledge/cards";
import { loadApprovedCards } from "@/lib/knowledge/load";
import { selectCards } from "@/lib/knowledge/select";
import { PARTIAL } from "./last-run";
import { markRunning } from "./running";
import { sourcesText } from "./source-text";
import type { SourceFile } from "./sources";
import { saveReply, saveTurn } from "./store";
import { continuation, endReason, failedEnd, newDraft, nextRepair, partSaved, type AttemptEnd, type Repair } from "./attempts";
import { ReportStreamParser, type ReportEvent, type ReportTag } from "./stream";
import { completedTurns } from "./turn";
import { msg, sentence, type Message } from "@/lib/i18n/errors";

const HISTORY_TURNS = 10;
export { MAX_MESSAGE } from "@/lib/message-limit";

export type TurnEvent = Exclude<ReportEvent, { type: "error" | "lang" | "replyLang" }>
  /** The model started writing a part; a slide's index is its place in the turn, as on the slide event. */
  | { type: "writing"; part: Exclude<ReportTag, "slide"> }
  | { type: "writing"; part: "slide"; index: number }
  /** Nothing is written for now, and why; null when the request is on its way again. */
  | { type: "pause"; pause: Pause | null }
  | { type: "saving" };
export type TurnOutcome =
  /** `partial`: set when the turn could not finish a new page and what is saved are its first slides: says so, and why. */
  | ({ status: "saved"; partial: Message | null } & Awaited<ReturnType<typeof saveTurn>>)
  /** The AI answered without writing a page: it needs to know more first. The reply is saved, no version is made. */
  | { status: "replied"; reply: string }
  | { status: "failed"; message: Message }
  /** The signal fired: nothing was saved and the caller stopped the turn. */
  | { status: "aborted" };

/** What a turn reaches outside itself through. Tests replace it; everything else takes the default. */
export type TurnIo = { stream: typeof streamReport; save: typeof saveTurn; reply: typeof saveReply; log: typeof logRun; cards: typeof loadApprovedCards; clock: TurnClock };
const defaultIo: TurnIo = { stream: streamReport, save: saveTurn, reply: saveReply, log: logRun, cards: loadApprovedCards, clock: turnClock };

async function rename(deckId: string, title: string) {
  await db.update(decks).set({ title }).where(eq(decks.id, deckId));
  revalidatePath("/home");
}

/**
 * Writes one turn: picks the reviewed product cards the instruction is about, streams the model, checks and saves
 * what it wrote as a new version with the assistant's reply, and names a page after its first draft. A call that is
 * cut off or that the parser rejects is repaired by up to MAX_REPAIRS further calls, which keep what was already
 * accepted. A model that goes silent is asked again once, in the same way. Nothing is saved when the turn still fails
 * or the signal fires; the user message then stays without a reply, which is how a failed turn is recognised, and the
 * reason is the error of the turn's last row in the run log.
 *
 * One exception: when a page is written for the first time and the time runs out, the model stays silent or the call fails,
 * the slides it finished are saved, with a reply that says so and why, and a turn with `resume` writes the rest. A page
 * that had content keeps it: a part of the new version would take the place of a whole one.
 */
export async function runTurn(o: {
  deck: typeof decks.$inferSelect; org: typeof orgs.$inferSelect; userId: string;
  message: string; slideIndex: number | null;
  /** The interface language of whoever sent the message. */
  uiLang: Lang;
  /** The page's own Markdown split into slides, when one slide is being changed. */
  slides: string[];
  /** A web page, where the content decides the structure, rather than a report written to be presented aloud. */
  page: boolean;
  /** The conversation before this turn's user message. */
  stored: { role: "user" | "assistant"; content: string }[];
  data: DeckData; sources: SourceFile[];
  /** Whether the AI may answer with a question instead of a page; without it such a turn fails, with the answer as the reason. */
  mayAsk: boolean;
  /** Goes on with a page whose first turn was saved in part: `slides` and `data` are kept, and `message` is that turn's instruction. */
  resume?: boolean;
  /** How long the model may work, when the request already spent part of its time limit; TURN_BUDGET_MS otherwise. */
  budgetMs?: number;
  signal?: AbortSignal; onEvent?: (ev: TurnEvent) => void;
}, io: TurnIo = defaultIo): Promise<TurnOutcome> {
  const { deck, org, userId, message, slideIndex, signal } = o;
  const release = markRunning(deck.id);
  const time = turnTime(io.clock, o.budgetMs ?? TURN_BUDGET_MS);
  /** What the model calls get: fires when the caller stops the turn or it runs out of time. */
  const modelSignal = signal ? AbortSignal.any([signal, time.deadline]) : time.deadline;
  const log = (extra: Record<string, unknown>, run: Pick<Parameters<typeof logRun>[0], "usage" | "durationMs" | "status" | "error">) =>
    io.log({ orgId: org.id, deckId: deck.id, userId, kind: "report", input: { slide: slideIndex, instruction: message, ...(o.resume ? { resume: true, slides: o.slides.length } : {}), ...extra, turnMs: time.spent() }, ...run }); // kind-audit:ok
  const draft = newDraft();
  if (o.resume) {
    draft.slides.push(...o.slides);
    draft.values.push(...Object.values(o.data.values));
    draft.charts.push(...Object.values(o.data.charts));
    draft.lang = deck.lang;
  }
  /** What the page had before this turn: it is saved again as it is, not as something the AI wrote now. */
  const kept = { slides: draft.slides.length, values: draft.values.length, charts: draft.charts.length };
  // the model is asked for a new page, and shown what it has of it as its own unfinished answer
  const markdown = o.resume ? "" : slideIndex === null ? deck.markdown : o.slides[slideIndex];
  const data: DeckData = o.resume ? { values: {}, charts: {} } : o.data;
  const earlier = o.stored.filter((s) => s.role === "user").map((s) => s.content);
  const said = [...earlier, message];
  let knowledge = NO_CARDS;

  /** One model call. Adds what it wrote to the draft, logs the call as its own run, and says how it ended. */
  const attempt = async (repair: Repair | null): Promise<AttemptEnd> => {
    const started = Date.now();
    const parser = new ReportStreamParser();
    let usage: Parameters<typeof logRun>[0]["usage"] = null;
    let replied = false;
    let chars = 0;
    const trace = newTrace();
    const stage = repair ? `slides-${repair.kind}` as const : "slides";
    const at = (): At => ({ stage, deck: deck.id, afterMs: Date.now() - started, chars, ...traceAt(trace) });
    // the part being written, with the slides finished before it, so the next slide counts as a new part
    let writing: string | null = null;
    // Takes in parsed events; returns why when the parser rejected the output.
    const take = (events: ReportEvent[]) => {
      for (const ev of events) {
        if (ev.type === "error") return { reason: ev.message, detail: ev.detail };
        // the first one counts: a <lang> before the reply is a slip for <reply-lang>
        if (ev.type === "lang") { draft.lang ??= langCode(ev.code); continue; }
        if (ev.type === "replyLang") { draft.replyLang = langCode(ev.code) ?? draft.replyLang; continue; }
        if (ev.type === "data") { draft.values.push(...ev.values); draft.charts.push(...ev.charts); draft.rejected.push(...ev.rejected); o.onEvent?.(ev); }
        // the parser counts from 0 in every call; the slide's place is its place in the turn
        else if (ev.type === "slide") { o.onEvent?.({ ...ev, index: (slideIndex ?? 0) + draft.slides.length }); draft.slides.push(ev.markdown); }
        else { draft.reply = ev.text; replied = true; o.onEvent?.(ev); }
      }
      return null;
    };
    let end: AttemptEnd | null = null;
    try {
      for await (const part of io.stream({
        orgId: org.id, deckId: deck.id, userId, theme: deck.theme, lang: deck.lang, page: o.page,
        author: authorOf(org),
        history: completedTurns(o.stored, HISTORY_TURNS),
        instruction: message, reply: { earlier, uiLang: o.uiLang }, markdown, data,
        slideIndex, sources: o.sources, knowledge, repair,
        call: { signal: modelSignal, retryUntil: time.retryUntil, trace, at: { stage, deck: deck.id }, onPause: (pause) => o.onEvent?.({ type: "pause", pause }) },
      })) {
        if (signal?.aborted) break;
        if (typeof part === "string") {
          if (time.deadline.aborted) break;
          chars += part.length;
          const refused = take(parser.push(part));
          const open = parser.open;
          const now = open && `${open} ${draft.slides.length}`;
          if (now !== writing) {
            writing = now;
            if (open === "slide") o.onEvent?.({ type: "writing", part: "slide", index: (slideIndex ?? 0) + draft.slides.length });
            else if (open) o.onEvent?.({ type: "writing", part: open });
          }
          if (refused === null) continue;
          end = { kind: "rejected", ...refused };
        } else {
          usage = part.usage;
          const refused = take(parser.end());
          if (part.stop === "refused") end = failedEnd(msg("ai.refused"));
          // a reply that arrived whole is the end of the output, whatever the limit cut after it
          else if (part.stop !== "complete" && replied) end = { kind: "complete" };
          else if (part.stop === "truncated") end = { kind: "truncated" };
          else if (part.stop === "stalled") end = { kind: "stalled", message: describeAiError(new AiStalled(), at()) };
          else end = refused === null ? { kind: "complete" } : { kind: "rejected", ...refused };
        }
        break;
      }
    } catch (e) {
      if (!modelSignal.aborted) {
        end = failedEnd(describeAiError(e, at()));
        if (replied && end.kind !== "refused") end = { kind: "complete" };
      }
    }
    if (signal?.aborted) end = { kind: "aborted" };
    else if (!end && time.deadline.aborted) end = replied ? { kind: "complete" } : { kind: "timeout", message: describeAiError(new AiTimeout(), at()) };
    end ??= { kind: "failed", message: msg("ai.interrupted") };
    await log({ ...(knowledge.cards.length ? { cards: knowledge.cards.length } : {}), ...(repair ? { attempt: draft.calls + 1, repair: repair.kind } : {}), ...traceInput(trace), chars }, {
      usage, durationMs: Date.now() - started,
      status: end.kind === "complete" ? "ok" : "failed", error: end.kind === "complete" ? undefined : endReason(end),
    });
    return end;
  };

  try {
    knowledge = selectCards(await io.cards(org.id), {
      message, context: [deck.title, markdown, ...said, sourcesText(o.sources)].join("\n"),
      cited: Object.values(o.data.values).flatMap((v) => (v.source?.kind === "card" ? [v.source.cardId] : [])),
    });
    let last: AttemptEnd;
    let repair: Repair | null = o.resume ? continuation(draft, { kind: "timeout" }) : null;
    do {
      last = draft.last = await attempt(repair);
      draft.calls++;
      if (last.kind === "stalled") draft.stalls++;
      repair = modelSignal.aborted || (last.kind === "stalled" && !time.mayAskAgain()) ? null : nextRepair(draft);
      if (repair?.cause.kind === "stalled") o.onEvent?.({ type: "pause", pause: "asked-again" });
    } while (repair);
    if (signal?.aborted || last.kind === "aborted") return { status: "aborted" };
    const isNew = slideIndex === null && (o.resume || !deck.markdown.trim());
    const pages = draft.slides.filter((s) => s.trim()).length;
    const partial = isNew && draft.slides.slice(kept.slides).some((s) => s.trim()) ? partSaved(last, pages) : null;
    if (last.kind !== "complete" && !partial) return { status: "failed", message: endReason(last) };
    const asked = !draft.slides.some((s) => s.trim()) && !draft.values.length && !draft.charts.length ? draft.reply : "";
    if (asked && !o.mayAsk) {
      const reason = msg("ai.asked", { reply: asked });
      await log({ stage: "save" }, { durationMs: 0, status: "failed", error: reason });
      return { status: "failed", message: reason };
    }
    const noticeLang = addedTextLang(draft.replyLang, o.uiLang);
    if (partial || !draft.reply) {
      draft.reply = partial ? translate(noticeLang, "{saved}。点「继续写」，AI 会接着写剩下的，不会改动这 {n} 页。", { saved: sentence(noticeLang, partial), n: pages }) : translate(noticeLang, "已完成。");
      o.onEvent?.({ type: "reply", text: draft.reply });
    }
    o.onEvent?.({ type: "saving" });
    try {
      if (asked) {
        await io.reply({ deckId: deck.id, slideIndex, reply: asked });
        return { status: "replied", reply: asked };
      }
      const saved = await io.save({ deck, org, userId, instruction: message, slideIndex, slides: draft.slides, values: draft.values.slice(kept.values), charts: draft.charts.slice(kept.charts), reply: draft.reply, lang: draft.lang, noticeLang, rejected: draft.rejected,
        userText: said.join("\n"),
      });
      const title = nextTitle(deck.title, deck.markdown, saved.markdown, said);
      // the version is saved: a failed rename must not report the turn as unsaved
      if (title) await rename(deck.id, title).catch((e) => logFailure("name page", e, { deck: deck.id }));
      if (partial) await log({ stage: PARTIAL, slides: pages }, { durationMs: 0, status: "failed", error: partial });
      return { status: "saved", partial, ...saved };
    } catch (e) {
      const reason = describeSaveError(e, { deck: deck.id });
      await log({ stage: "save" }, { durationMs: 0, status: "failed", error: reason });
      return { status: "failed", message: reason };
    }
  } finally {
    release();
  }
}
