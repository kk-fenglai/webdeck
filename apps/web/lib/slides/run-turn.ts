// One AI turn on a web page or report, from the stored user message to the saved version. The studio's chat route
// streams its events to the browser; the connector runs it with nobody listening.
import type { DeckData } from "@webdeck/deck";
import type { decks, orgs } from "@/lib/db/schema";
import { streamReport } from "@/lib/ai/slides";
import { authorOf } from "@/lib/author";
import { addCost, chargeTurn, noCost, whyNotStart } from "@/lib/charging";
import { describeSaveError } from "@/lib/errors";
import { describeAiError, logRun } from "@/lib/ai/client";
import { addedTextLang } from "@/lib/ai/reply-language";
import { langCode, slidesText } from "@/lib/content-lang";
import { wordsIn, type Receipt } from "@/lib/receipt";
import { translate, type Lang } from "@/lib/i18n/core";
import { NO_CARDS } from "@/lib/knowledge/cards";
import { loadApprovedCards } from "@/lib/knowledge/load";
import { selectCards } from "@/lib/knowledge/select";
import { messagesForAi } from "./removed";
import { markRunning } from "./running";
import { prepareSources, readOf, sourcesText } from "./source-text";
import type { SourceFile } from "./sources";
import { saveReply, saveTurn } from "./store";
import { endReason, newDraft, nextRepair, type AttemptEnd, type Repair } from "./attempts";
import { ReportStreamParser, type ReportEvent, type ReportTag } from "./stream";
import { completedTurns, reportSlides } from "./turn";
import { TurnAborted } from "@/lib/pages/lock";
import { resolveImages } from "@/lib/pages/images";
import { findSlots, stripFileSlots } from "@/lib/pages/slots";
import { msg, sentence, type Message } from "@/lib/i18n/errors";

const HISTORY_TURNS = 10;
export { MAX_MESSAGE } from "@/lib/message-limit";

function slideImageNote(failed: number, errors: Message[], lang: Lang): string {
  const reasons = [...new Set(errors.map((e) => sentence(lang, e)))];
  if (lang === "zh") {
    return reasons.length
      ? `${failed} 张照片没有放上（${reasons.join("；")}）。`
      : `${failed} 张照片没有放上。`;
  }
  return reasons.length
    ? `${failed} photo${failed === 1 ? "" : "s"} could not be placed (${reasons.join("; ")}).`
    : `${failed} photo${failed === 1 ? "" : "s"} could not be placed.`;
}

export type TurnEvent = Exclude<ReportEvent, { type: "error" | "lang" | "replyLang" }>
  /** The model started writing a part; a slide's index is its place in the turn, as on the slide event. */
  | { type: "writing"; part: Exclude<ReportTag, "slide"> }
  | { type: "writing"; part: "slide"; index: number }
  | { type: "saving" };
export type TurnOutcome =
  | ({ status: "saved"; receipt: Receipt | null } & Awaited<ReturnType<typeof saveTurn>>)
  /** The AI answered without writing a page: it needs to know more first. The reply is saved, no version is made. */
  | { status: "replied"; reply: string }
  | { status: "failed"; message: Message }
  /** The signal fired: nothing was saved and the caller stopped the turn. */
  | { status: "aborted" };

/** What a turn reaches outside itself through. Tests replace it; everything else takes the default. */
export type TurnIo = { stream: typeof streamReport; save: typeof saveTurn; reply: typeof saveReply; log: typeof logRun; whyNotStart: typeof whyNotStart; charge: typeof chargeTurn; cards: typeof loadApprovedCards; resolveImages?: typeof resolveImages };
const defaultIo: TurnIo = { stream: streamReport, save: saveTurn, reply: saveReply, log: logRun, whyNotStart, charge: chargeTurn, cards: loadApprovedCards, resolveImages };

/**
 * Writes one turn: picks the reviewed product cards the instruction is about, streams the model, checks and saves
 * what it wrote as a new version with the assistant's reply. A call that is
 * cut off or that the parser rejects is repaired by up to MAX_REPAIRS further calls, which keep what was already
 * accepted. Nothing is saved when the turn still fails or the signal fires; the user message then stays without a
 * reply, which is how a failed turn is recognised, and the reason is the error of the turn's last row in the run log.
 */
export async function runTurn(o: {
  deck: typeof decks.$inferSelect; org: typeof orgs.$inferSelect; userId: string;
  message: string; slideIndex: number | null;
  /** The stored message the turn answers; the turn is charged once under it. */
  turnId: string;
  /** The interface language of whoever sent the message. */
  uiLang: Lang;
  /** The page's own Markdown split into slides, when one slide is being changed. */
  slides: string[];
  /** A web page, where the content decides the structure, rather than a report written to be presented aloud. */
  page: boolean;
  /** The conversation before this turn's user message. */
  stored: { role: "user" | "assistant"; content: string; attachments: string[] }[];
  data: DeckData; sources: SourceFile[];
  /** Whether the AI may answer with a question instead of a page; without it such a turn fails, with the answer as the reason. */
  mayAsk: boolean;
  /** Token returned by `takeLock`; when set, save/reply verifies and clears it atomically inside `FOR UPDATE`. */
  lockToken?: Date;
  signal: AbortSignal; onEvent?: (ev: TurnEvent) => void;
}, io: TurnIo = defaultIo): Promise<TurnOutcome> {
  const { deck, org, userId, message, turnId, slideIndex, signal } = o;
  const cost = noCost();
  const release = markRunning(deck.id);
  const log = (extra: Record<string, unknown>, run: Pick<Parameters<typeof logRun>[0], "usage" | "durationMs" | "status" | "error" | "model">) => {
    addCost(cost, "text", run.usage, deck.id);
    return io.log({ orgId: org.id, deckId: deck.id, userId, kind: "report", input: { slide: slideIndex, instruction: message, turn: turnId, ...extra }, ...run }); // kind-audit:ok
  };
  const draft = newDraft();
  const markdown = deck.markdown;
  const existingCount = reportSlides(markdown).length;
  const earlier = o.stored.filter((s) => s.role === "user").map((s) => s.content);
  const said = [...earlier, message];
  let knowledge = NO_CARDS;

  /** One model call. Adds what it wrote to the draft, logs the call as its own run, and says how it ended. */
  const attempt = async (repair: Repair | null): Promise<AttemptEnd> => {
    const started = Date.now();
    const parser = new ReportStreamParser();
    let usage: Parameters<typeof logRun>[0]["usage"];
    let replied = false;
    let chars = 0;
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
        else if (ev.type === "slide") {
          if (ev.replace !== undefined) {
            if (draft.slides.length > 0) return { reason: msg("ai.badData"), detail: '不要在同一轮里混用 <slide> 和 <slide replace="N">' };
            if (ev.replace < 0 || ev.replace >= o.slides.length) return { reason: msg("slide.gone"), detail: `没有第 ${ev.replace + 1} 页` };
            draft.replacements.push({ index: ev.replace, markdown: ev.markdown });
            o.onEvent?.({ ...ev, index: ev.replace });
          } else {
            if (draft.replacements.length > 0) return { reason: msg("ai.badData"), detail: '不要在同一轮里混用 <slide> 和 <slide replace="N">' };
            // the parser counts from 0 in every call; the slide's place is its place in the turn
            o.onEvent?.({ ...ev, index: draft.slides.length });
            draft.slides.push(ev.markdown);
          }
        }
        else { draft.reply = ev.text; replied = true; o.onEvent?.(ev); }
      }
      return null;
    };
    let end: AttemptEnd | null = null;
    try {
      for await (const part of io.stream({
        orgId: org.id, deckId: deck.id, userId, theme: deck.theme, lang: deck.lang, page: o.page,
        author: authorOf(org),
        history: completedTurns(messagesForAi(o.stored, o.sources), HISTORY_TURNS),
        instruction: message, reply: { earlier, uiLang: o.uiLang }, markdown, data: o.data,
        slideIndex, sources: o.sources, knowledge, repair, signal,
      })) {
        if (signal.aborted) break;
        if (typeof part === "string") {
          chars += part.length;
          const refused = take(parser.push(part));
          const open = parser.open;
          const writtenCount = draft.slides.length + draft.replacements.length;
          const now = open && `${open} ${writtenCount}`;
          if (now !== writing) {
            writing = now;
            if (open === "slide") o.onEvent?.({ type: "writing", part: "slide", index: parser.openReplace ?? writtenCount });
            else if (open) o.onEvent?.({ type: "writing", part: open });
          }
          if (refused === null) continue;
          end = { kind: "rejected", ...refused };
        } else {
          usage = part.usage;
          const refused = take(parser.end());
          if (part.stop === "refused") end = { kind: "failed", message: msg("ai.refused") };
          // a reply that arrived whole is the end of the output, whatever the limit cut after it
          else if (part.stop === "truncated") end = replied ? { kind: "complete" } : { kind: "truncated" };
          else end = refused === null ? { kind: "complete" } : { kind: "rejected", ...refused };
        }
        break;
      }
    } catch (e) {
      if (!signal.aborted) end = { kind: "failed", message: describeAiError(e, { stage: repair ? `slides-${repair.kind}` : "slides", deck: deck.id, afterMs: Date.now() - started, chars }) };
    }
    if (signal.aborted) end = { kind: "aborted" };
    end ??= { kind: "failed", message: msg("ai.interrupted") };
    // On a multi-slide deck, whole-deck <slide> output must carry <lang> (targeted edits use
    // <slide replace="N"> without <lang>). Unnumbered <slide> without <lang> cannot be told from
    // forgotten replace="N"; reject and retry rather than wiping untouched slides.
    if (end.kind === "complete" && draft.replacements.length === 0 && draft.slides.length > 0 && existingCount > 1 && draft.lang === null) {
      const count = draft.slides.length;
      draft.slides.length = 0;
      draft.values.length = 0;
      draft.charts.length = 0;
      draft.rejected.length = 0;
      draft.reply = "";
      draft.lang = null;
      end = {
        kind: "rejected",
        reason: msg("ai.badData"),
        detail: `当前文稿有 ${existingCount} 页，输出了 ${count} 个不带页号的 <slide> 且缺少 <lang>。若只修改其中几页，请使用 <slide replace="N">（N 从 1 开始）且不写 <lang>；若要改写整份（含增删、调序或合并为 1 页），请在开头写 <lang>…</lang> 并按顺序输出全部页面。`,
      };
    }
    await log({ ...(knowledge.cards.length ? { cards: knowledge.cards.length } : {}), ...(repair ? { attempt: draft.calls + 1, repair: repair.kind } : {}) }, {
      usage, durationMs: Date.now() - started,
      status: end.kind === "complete" ? "ok" : "failed", error: end.kind === "complete" ? undefined : end.kind === "aborted" && signal.reason?.name === "TimeoutError" ? msg("timeout") : endReason(end),
    });
    return end;
  };

  try {
    const prepared = prepareSources(o.sources);
    if (!prepared.ok) {
      await log({ stage: "start" }, { model: null, durationMs: 0, status: "failed", error: prepared.message });
      return { status: "failed", message: prepared.message };
    }
    const low = await io.whyNotStart(userId, true);
    if (low) {
      await log({ stage: "start" }, { model: null, durationMs: 0, status: "failed", error: low });
      return { status: "failed", message: low };
    }
    knowledge = selectCards(await io.cards(org.id), {
      message, context: [deck.title, markdown, ...said, sourcesText(o.sources)].join("\n"),
      cited: Object.values(o.data.values).flatMap((v) => (v.source?.kind === "card" ? [v.source.cardId] : [])),
    });
    let last: AttemptEnd;
    let repair: Repair | null = null;
    do {
      last = draft.last = await attempt(repair);
      draft.calls++;
      repair = signal.aborted ? null : nextRepair(draft);
    } while (repair);
    if (signal.aborted || last.kind === "aborted") return { status: "aborted" };
    if (last.kind !== "complete") return { status: "failed", message: endReason(last) };
    const hasSlides = draft.slides.some((s) => s.trim()) || draft.replacements.some((r) => r.markdown.trim());
    const asked = !hasSlides && !draft.values.length && !draft.charts.length ? draft.reply : "";
    if (asked && !o.mayAsk) {
      const reason = msg("ai.asked", { reply: asked });
      await log({ stage: "save" }, { durationMs: 0, status: "failed", error: reason });
      return { status: "failed", message: reason };
    }
    const noticeLang = addedTextLang(draft.replyLang, o.uiLang);
    if (!draft.reply) {
      draft.reply = translate(noticeLang, "已完成。");
      o.onEvent?.({ type: "reply", text: draft.reply });
    }
    o.onEvent?.({ type: "saving" });
    try {
      if (asked) {
        await io.reply({ deckId: deck.id, slideIndex, reply: asked, userId, lockToken: o.lockToken });
        return { status: "replied", reply: asked };
      }
      let slides = draft.slides;
      let replacements = draft.replacements;
      const targetTexts = replacements.length ? replacements.map((r) => r.markdown) : slides;
      if (targetTexts.some((s) => findSlots(s).some((slot) => slot.kind === "file"))) {
        let sep = "\n<!-- wd-slide-sep -->\n";
        while (targetTexts.some((s) => s.includes(sep))) sep = `\n<!-- wd-slide-sep-${Math.random().toString(36).slice(2)} -->\n`;
        const imageErrors: Message[] = [];
        const resolved = await (io.resolveImages ?? resolveImages)({
          deck: { id: deck.id, orgId: org.id }, userId, turnId,
          html: targetTexts.join(sep), files: new Set(o.sources.map((s) => s.id)), generate: false, signal,
          onError: (reason) => imageErrors.push(reason),
        });
        if (signal.aborted) return { status: "aborted" };
        let resolvedTexts = resolved.html.split(sep);
        if (resolved.failed > 0) {
          resolvedTexts = resolvedTexts.map(stripFileSlots);
          const note = slideImageNote(resolved.failed, imageErrors, noticeLang);
          const prev = replacements.length
            ? replacements.map((r) => o.slides[r.index] ?? "")
            : slideIndex === null ? o.slides : [o.slides[slideIndex] ?? ""];
          const unchanged = prev.length > 0 && resolvedTexts.length === prev.length
            && resolvedTexts.every((s, i) => s.trim() === (prev[i] ?? "").trim())
            && !draft.values.length && !draft.charts.length;
          if (unchanged) {
            o.onEvent?.({ type: "reply", text: note });
            await io.reply({ deckId: deck.id, slideIndex, reply: note, userId, lockToken: o.lockToken });
            return { status: "replied", reply: note };
          }
          draft.reply = [note, draft.reply].filter(Boolean).join("\n\n");
          o.onEvent?.({ type: "reply", text: draft.reply });
        }
        if (replacements.length) {
          replacements = replacements.map((r, i) => ({ ...r, markdown: resolvedTexts[i] ?? r.markdown }));
        } else {
          slides = resolvedTexts;
        }
      }
      let receipt: Receipt | null = null;
      const wroteSlides = replacements.length ? replacements.map((r) => r.markdown) : slides;
      const work = { ...readOf(o.sources), wrote: wordsIn(slidesText(wroteSlides.join("\n\n---\n\n"))).length };
      const saved = await io.save({
        deck, org, userId, instruction: message,
        slideIndex: replacements.length ? slideIndex : null,
        slides,
        ...(replacements.length ? { replacements } : {}),
        values: draft.values, charts: draft.charts, reply: draft.reply, lang: draft.lang, noticeLang, rejected: draft.rejected,
        userText: said.join("\n"), lockToken: o.lockToken,
        pay: async (tx) => { receipt = await io.charge(tx, { userId, turnId, kind: "slides", cost, work }); },
      });
      return { status: "saved", receipt, ...saved };
    } catch (e) {
      if (e instanceof TurnAborted) return { status: "aborted" };
      const reason = describeSaveError(e, { deck: deck.id });
      await log({ stage: "save" }, { durationMs: 0, status: "failed", error: reason });
      return { status: "failed", message: reason };
    }
  } finally {
    release();
  }
}
