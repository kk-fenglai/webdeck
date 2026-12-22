// One AI turn on a free page, from the employee's sentence to the saved version. The chat route streams its events.
import type { decks } from "@/lib/db/schema";
import { AiFailure, AiStalled, AiTimeout, describeAiError, hitLengthLimit, logRun, newTrace, traceAt, traceInput, type CallOpts, type Pause, type StreamEnd, type Trace, type Usage } from "@/lib/ai/client";
import { draftPage, editPage, pageReply, rewritePage, type PageAttachment } from "@/lib/ai/page";
import { addedTextLang, type ReplyContext } from "@/lib/ai/reply-language";
import { TURN_BUDGET_MS, turnClock, turnTime, type TurnClock } from "@/lib/ai/turn-time";
import { wordingNotices } from "@/lib/ai/style-rules";
import type { Author } from "@/lib/author";
import { htmlLang, pageText } from "@/lib/content-lang";
import { describeSaveError, logFailure } from "@/lib/errors";
import { translate, type Lang } from "@/lib/i18n/core";
import type { CardSelection } from "@/lib/knowledge/cards";
import { loadApprovedCards } from "@/lib/knowledge/load";
import { selectCards } from "@/lib/knowledge/select";
import { createPageVersion, currentPageVersion } from "@/lib/publish";
import { resolveImages } from "./images";
import { acquireLock, busyMessage, lockHolderName, releaseLock } from "./lock";
import { applyEdits, extractDocument } from "./patch";
import { findSlots } from "./slots";
import { msg, type Message } from "@/lib/i18n/errors";

type Deck = typeof decks.$inferSelect;

export type PageEvent =
  | { type: "progress"; chars: number }
  /** Nothing is written for now, and why; null when the request is on its way again. */
  | { type: "pause"; pause: Pause | null }
  /** Pictures being drawn: `done` of `total` are finished. */
  | { type: "drawing"; done: number; total: number }
  | { type: "images"; generated: number; leftover: number; failed: number }
  | { type: "saving" }
  | { type: "reply"; text: string }
  | { type: "done"; notices: string[]; versionId: string }
  | { type: "error"; message: Message };

export type PageTurnOutcome = { status: "saved"; notices: string[]; versionId: string } | { status: "failed"; message: Message } | { status: "aborted" };

/** What a turn reaches outside itself through. Tests replace it; everything else takes the default. */
export type PageTurnIo = {
  draft: typeof draftPage; edit: typeof editPage; rewrite: typeof rewritePage;
  resolveImages: typeof resolveImages;
  save: typeof createPageVersion; acquire: typeof acquireLock; release: typeof releaseLock; log: typeof logRun;
  cards: typeof loadApprovedCards;
  /** The page's current version, read after the lock is taken; null before the first version. */
  current: typeof currentPageVersion;
  /** The display name of a lock holder other than `userId`, for the busy message. */
  holder: (deckId: string, userId: string) => Promise<string | null>;
  clock: TurnClock;
};

const defaultIo: PageTurnIo = {
  draft: draftPage, edit: editPage, rewrite: rewritePage, resolveImages,
  save: createPageVersion, acquire: acquireLock, release: releaseLock, log: logRun, cards: loadApprovedCards,
  current: currentPageVersion, holder: (deckId, userId) => lockHolderName(deckId, userId),
  clock: turnClock,
};

/** Images are drawn only when at least this much of the budget is left; otherwise they wait for a later turn. */
const IMAGE_RESERVE_MS = 130_000;

/** Characters between two progress events while the page streams; the first chunk always sends one. */
const PROGRESS_STEP = 400;

/** Ends the turn early with this outcome. */
class Stop extends Error {
  constructor(readonly outcome: PageTurnOutcome) { super("stop"); }
}

function imageNote(r: { generated: number; leftover: number; failed: number }, lang: Lang): string {
  const zh = lang === "zh";
  const parts = zh
    ? [r.generated && `这次生成了 ${r.generated} 张图`, r.leftover && `还有 ${r.leftover} 处图片没有生成，说一句"生成剩下的图"就会补上`, r.failed && `${r.failed} 处图片没有放上，仍是占位`]
    : [r.generated && `${r.generated} image${r.generated === 1 ? "" : "s"} generated`, r.leftover && `${r.leftover} more not generated yet; say "generate the remaining images" to add them`, r.failed && `${r.failed} image${r.failed === 1 ? "" : "s"} could not be placed and still show a placeholder`];
  const text = parts.filter(Boolean).join(zh ? "；" : "; ");
  return text ? text + (zh ? "。" : ".") : "";
}

/**
 * Writes one turn under the page's lock: the first turn drafts the whole page; later turns ask for replacements and
 * fall back to one full rewrite when they do not apply. Image placeholders are then filled and the page is saved as a
 * new version with the reply. Nothing is saved when the turn fails, the lock is lost, or the signal fires; the lock is
 * released in every case (also when the caller took it: `lockHeld`). Model calls stop at the turn's deadline (TURN_BUDGET_MS), and images are drawn only when
 * IMAGE_RESERVE_MS of it is left. A model that goes silent is asked again once, from the start: a page is one document, and
 * the first half of one is no page, so it can be neither continued nor saved.
 */
export async function runPageTurn(o: {
  deck: Deck; userId: string; message: string;
  replyContext: ReplyContext;
  author: Author;
  /** The files linked to the page: what the model may cite, and the only files an image slot may show. */
  attachments: PageAttachment[];
  signal: AbortSignal; onEvent: (e: PageEvent) => void;
  /** The caller already took the lock strictly (before storing the message); the turn only renews and releases it. */
  lockHeld?: boolean;
  /** How long the model may work, when the request already spent part of its time limit; TURN_BUDGET_MS otherwise. */
  budgetMs?: number;
}, io: PageTurnIo = defaultIo): Promise<PageTurnOutcome> {
  const { deck, userId, message, replyContext, author, attachments, signal } = o;
  const time = turnTime(io.clock, o.budgetMs ?? TURN_BUDGET_MS);
  const { deadline } = time;
  /** What the model calls get: fires when the caller stops the turn or it runs out of time. */
  const modelSignal = AbortSignal.any([signal, deadline]);
  const busy = async (): Promise<PageTurnOutcome> => ({ status: "failed", message: busyMessage(await io.holder(deck.id, userId)) });
  const stopIfAborted = () => { if (signal.aborted) throw new Stop({ status: "aborted" }); };
  const stopIfStopped = () => {
    stopIfAborted();
    if (deadline.aborted) throw new Stop({ status: "failed", message: msg("ai.timeout") });
  };
  type ModelStage = "draft" | "rewrite" | "edit";
  const callFor = (stage: ModelStage, trace: Trace): CallOpts & { signal: AbortSignal } =>
    ({ signal: modelSignal, retryUntil: time.retryUntil, trace, at: { stage, deck: deck.id }, onPause: (pause) => o.onEvent({ type: "pause", pause }) });
  const atOf = (stage: ModelStage, started: number, trace: Trace, chars?: number) => ({ stage, deck: deck.id, afterMs: Date.now() - started, chars, ...traceAt(trace) });
  /** Why a call that was stopped ended; the server log gets a line when it was the time. */
  const stopped = (stage: ModelStage, started: number, trace: Trace, chars?: number) =>
    signal.aborted ? msg("aborted") : describeAiError(new AiTimeout(), atOf(stage, started, trace, chars));
  /** Logs a model call that threw, and returns what to throw on: a failure with its reason, unless the turn was stopped. */
  const failedCall = async (stage: ModelStage, started: number, trace: Trace, e: unknown, chars?: number) => {
    const failure = modelSignal.aborted ? null : new AiFailure(describeAiError(e, atOf(stage, started, trace, chars)));
    await log(stage, started, null, failure?.said ?? stopped(stage, started, trace, chars), { ...traceInput(trace), chars });
    return failure ?? e;
  };
  const log = (stage: string, started: number, usage: Usage | null, error?: Message, extra: Record<string, unknown> = {}) =>
    io.log({ orgId: deck.orgId, deckId: deck.id, userId, kind: "page", input: { stage, instruction: message, ...extra, turnMs: time.spent() }, usage, durationMs: Date.now() - started, status: error ? "failed" : "ok", error });

  type Result = { html: string; reply: string; replyLang: string | null; lang: string | null };

  /** Reads one streamed document to its end; logs the call. After a silence it asks for the document once more (`again`). */
  const written = async (stage: "draft" | "rewrite", write: (call: CallOpts & { signal: AbortSignal }) => AsyncGenerator<string | StreamEnd>, again = false): Promise<Result> => {
    const started = Date.now();
    const trace = newTrace();
    let out = "";
    let end: StreamEnd | null = null;
    let reported = 0;
    try {
      for await (const part of write(callFor(stage, trace))) {
        if (modelSignal.aborted) break;
        if (typeof part !== "string") { end = part; break; }
        out += part;
        if (!reported || out.length - reported >= PROGRESS_STEP) { reported = out.length; o.onEvent({ type: "progress", chars: out.length }); }
      }
    } catch (e) {
      throw await failedCall(stage, started, trace, e, out.length);
    }
    if (modelSignal.aborted) {
      await log(stage, started, end?.usage ?? null, stopped(stage, started, trace, out.length), { ...traceInput(trace), chars: out.length });
      stopIfStopped();
    }
    const html = extractDocument(out);
    const extra = { ...(again ? { repair: "retry" } : {}), ...traceInput(trace), chars: out.length };
    if (end?.stop === "stalled" && !html) {
      const message = describeAiError(new AiStalled(), atOf(stage, started, trace, out.length));
      await log(stage, started, end.usage, message, extra);
      if (again || !time.mayAskAgain()) throw new Stop({ status: "failed", message });
      o.onEvent({ type: "pause", pause: "asked-again" });
      return written(stage, write, true);
    }
    const error = end?.stop === "refused" ? msg("ai.refused") : html ? undefined : msg(end?.stop === "truncated" ? "ai.tooBig" : "ai.incomplete");
    await log(stage, started, end?.usage ?? null, error, extra);
    if (error || !html) throw new Stop({ status: "failed", message: error ?? msg("ai.incomplete") });
    const reply = pageReply(out);
    return { html, reply: reply.text, replyLang: reply.lang, lang: htmlLang(html) };
  };

  /**
   * The replacements applied to the current page, or null when they do not apply and the page must be rewritten.
   * No replacements at all is a rewrite too, unless the page still has pictures to draw: then the turn only draws them.
   * So is an answer cut off at its token limit: the replacements were too many to list.
   */
  const patched = async (current: string, knowledge: CardSelection): Promise<Result | null> => {
    const started = Date.now();
    const trace = newTrace();
    let answer: Awaited<ReturnType<typeof io.edit>>;
    try {
      answer = await io.edit({ html: current, message, reply: replyContext, author, attachments, knowledge, call: callFor("edit", trace) });
    } catch (e) {
      const failure = await failedCall("edit", started, trace, e);
      if (hitLengthLimit(e) && !modelSignal.aborted) return null;
      throw failure;
    }
    if (answer.mode === "rewrite" || (!answer.edits.length && !findSlots(current).some((s) => s.kind === "gen"))) {
      await log("edit", started, answer.usage, undefined, { mode: "rewrite", ...traceInput(trace) });
      return null;
    }
    const applied = applyEdits(current, answer.edits);
    const html = applied.ok ? extractDocument(applied.html) : null;
    await log("edit", started, answer.usage, undefined, { mode: "patch", edits: answer.edits.length, ...traceInput(trace), ...(applied.ok ? {} : { rejected: applied.reason }) });
    if (!html) return null;
    // a change to a part of the page names a language only by changing the one the document had
    const lang = htmlLang(html);
    return { html, reply: answer.reply, replyLang: answer.replyLang, lang: lang === htmlLang(current) ? null : lang };
  };

  // Strict: a turn already running for this same user (another tab, a double submit) also keeps this one out.
  if (!o.lockHeld && !(await io.acquire(deck.id, userId, { renew: false }))) return busy();
  try {
    stopIfAborted();
    const current = await io.current(deck.id);
    const knowledge = selectCards(await io.cards(deck.orgId), { message, context: [deck.title, current?.html ?? "", ...attachments.map((a) => a.text)].join("\n"), cited: [] });
    const result = current === null
      ? await written("draft", (call) => io.draft({ message, reply: replyContext, author, attachments, knowledge, call }))
      : (await patched(current.html, knowledge)) ?? await written("rewrite", (call) => io.rewrite({ html: current.html, message, reply: replyContext, author, attachments, knowledge, call }));
    stopIfStopped();

    const generate = time.left() >= IMAGE_RESERVE_MS;
    // Images stop at the deadline too (unfinished ones stay placeholders), so the save still fits in the route's limit.
    const images = await io.resolveImages({ deck, userId, html: result.html, files: new Set(attachments.map((a) => a.id)), generate, signal: modelSignal,
      onProgress: (done, total) => o.onEvent({ type: "drawing", done, total }) });
    o.onEvent({ type: "images", generated: images.generated, leftover: images.leftover, failed: images.failed });
    stopIfAborted();
    const added = addedTextLang(result.replyLang, replyContext.uiLang);
    const reply = [result.reply || translate(added, "页面已更新。"), imageNote(images, added)].filter(Boolean).join("\n\n");
    const notices = wordingNotices(pageText(images.html), added);

    // A turn can outlast the lock's lifetime: renew it, and save nothing if someone else took the page meanwhile.
    if (!(await io.acquire(deck.id, userId, { renew: true }))) return await busy();
    let saved: Awaited<ReturnType<typeof io.save>>;
    o.onEvent({ type: "saving" });
    try {
      saved = await io.save(deck, images.html, userId, message, current?.versionId ?? null, { text: reply, notices }, result.lang);
    } catch (e) {
      const reason = describeSaveError(e, { deck: deck.id });
      await log("save", Date.now(), null, reason);
      return { status: "failed", message: reason };
    }
    o.onEvent({ type: "reply", text: reply });
    return { status: "saved", notices, versionId: saved.versionId };
  } catch (e) {
    if (signal.aborted) return { status: "aborted" };
    if (e instanceof Stop) return e.outcome;
    if (deadline.aborted) return { status: "failed", message: msg("ai.timeout") };
    return { status: "failed", message: describeAiError(e, { stage: "page", deck: deck.id }) };
  } finally {
    await io.release(deck.id, userId).catch((e) => logFailure("release page lock", e, { deck: deck.id }));
  }
}
