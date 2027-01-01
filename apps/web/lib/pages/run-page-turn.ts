// One AI turn on a free page, from the employee's sentence to the saved version. The chat route streams its events.
import type { decks } from "@/lib/db/schema";
import { AiFailure, describeAiError, hitLengthLimit, logRun, usageOfFailed, type StreamEnd, type Usage } from "@/lib/ai/client";
import { draftPage, editPage, pageReply, rewritePage, type PageAttachment, type PageHistoryTurn } from "@/lib/ai/page";
import { addedTextLang, type ReplyContext } from "@/lib/ai/reply-language";
import { wordingNotices } from "@/lib/ai/style-rules";
import type { Author } from "@/lib/author";
import { addCost, chargeTurn, noCost, whyNotStart } from "@/lib/charging";
import { htmlLang, pageText } from "@/lib/content-lang";
import { describeSaveError, logFailure } from "@/lib/errors";
import { translate, type Lang } from "@/lib/i18n/core";
import type { CardSelection } from "@/lib/knowledge/cards";
import { loadApprovedCards } from "@/lib/knowledge/load";
import { selectCards } from "@/lib/knowledge/select";
import { createPageVersion, currentPageVersion } from "@/lib/publish";
import { newWords, wordsIn, type Receipt } from "@/lib/receipt";
import { prepareSources } from "@/lib/slides/source-text";
import { saveReply } from "@/lib/slides/store";
import { resolveImages } from "./images";
import { acquireLock, busyMessage, lockHolderName, releaseLock, TurnAborted } from "./lock";
import { applyEdits, extractDocument } from "./patch";
import { findSlots } from "./slots";
import { msg, type Message } from "@/lib/i18n/errors";
import { deadline as deadlineFrom, TURN_BUDGET_MS } from "@/lib/time-budget";

type Deck = typeof decks.$inferSelect;

export type PageEvent =
  | { type: "progress"; chars: number }
  /** Pictures being drawn: `done` of `total` are finished. */
  | { type: "drawing"; done: number; total: number }
  | { type: "images"; generated: number; leftover: number; failed: number }
  | { type: "saving" }
  | { type: "reply"; text: string }
  | { type: "done"; notices: string[]; versionId: string; receipt: Receipt | null }
  | { type: "error"; message: Message };

export type PageTurnOutcome =
  | { status: "saved"; notices: string[]; versionId: string; receipt: Receipt | null }
  | { status: "replied"; reply: string }
  | { status: "failed"; message: Message }
  | { status: "aborted" };

/** What a turn reaches outside itself through. Tests replace it; everything else takes the default. */
export type PageTurnIo = {
  draft: typeof draftPage; edit: typeof editPage; rewrite: typeof rewritePage;
  resolveImages: typeof resolveImages;
  save: typeof createPageVersion; reply: typeof saveReply; whyNotStart: typeof whyNotStart; charge: typeof chargeTurn; acquire: typeof acquireLock; release: typeof releaseLock; log: typeof logRun;
  cards: typeof loadApprovedCards;
  /** The page's current version, read after the lock is taken; null before the first version. */
  current: typeof currentPageVersion;
  /** The display name of a lock holder other than `userId`, for the busy message. */
  holder: (deckId: string, userId: string) => Promise<string | null>;
  /** The turn's time: `deadline(ms)` is a signal that fires `ms` from now. */
  clock: { now: () => number; deadline: (ms: number) => AbortSignal };
};

const defaultIo: PageTurnIo = {
  draft: draftPage, edit: editPage, rewrite: rewritePage, resolveImages,
  save: createPageVersion, reply: saveReply, whyNotStart, charge: chargeTurn, acquire: acquireLock, release: releaseLock, log: logRun, cards: loadApprovedCards,
  current: currentPageVersion, holder: (deckId, userId) => lockHolderName(deckId, userId),
  clock: { now: Date.now, deadline: (ms) => deadlineFrom(ms, Date.now()) },
};

/** Images are drawn only when at least this much of the budget is left; otherwise they wait for a later turn. */
const IMAGE_RESERVE_MS = 130_000;

/** Characters between two progress events while the page streams; the first chunk always sends one. */
const PROGRESS_STEP = 400;

/** Ends the turn early with this outcome. */
class Stop extends Error {
  constructor(readonly outcome: PageTurnOutcome) { super("stop"); }
}

function imageNote(r: { generated: number; leftover: number; over: number; failed: number }, lang: Lang): string {
  const zh = lang === "zh";
  const parts = zh
    ? [r.generated && `这次生成了 ${r.generated} 张图`, r.leftover && `还有 ${r.leftover} 处图片没有生成，说一句"生成剩下的图"就会补上`, r.over && `这个网页能生成的图已经用完，还有 ${r.over} 处没有图，可以上传你自己的图片放进去`, r.failed && `${r.failed} 处图片没有放上，仍是占位`]
    : [r.generated && `${r.generated} image${r.generated === 1 ? "" : "s"} generated`, r.leftover && `${r.leftover} more not generated yet; say "generate the remaining images" to add them`, r.over && `this page has had all the pictures Allpage can draw for it; ${r.over} place${r.over === 1 ? " is" : "s are"} still empty, and you can upload your own pictures for ${r.over === 1 ? "it" : "them"}`, r.failed && `${r.failed} image${r.failed === 1 ? "" : "s"} could not be placed and still show a placeholder`];
  const text = parts.filter(Boolean).join(zh ? "；" : "; ");
  return text ? text[0].toUpperCase() + text.slice(1) + (zh ? "。" : ".") : "";
}

/**
 * Writes one turn under the page's lock: the first turn drafts the whole page; later turns ask for replacements and
 * fall back to one full rewrite when they do not apply. Image placeholders are then filled and the page is saved as a
 * new version with the reply. Nothing is saved when the turn fails, the lock is lost, or the signal fires; the lock is
 * released in every case (also when the caller took it: `lockHeld`). Model calls stop at the turn's deadline (TURN_BUDGET_MS), and images are drawn only when
 * IMAGE_RESERVE_MS of it is left.
 */
export async function runPageTurn(o: {
  deck: Deck; userId: string; message: string;
  /** The stored message the turn answers; the turn is charged once under it. */
  turnId: string;
  replyContext: ReplyContext;
  /** Recent completed chat turns so short follow-ups ("好", "Yes", "不用了") to a clarifying question work. */
  history?: PageHistoryTurn[];
  author: Author;
  /** The files linked to the page: what the model may cite, and the only files an image slot may show. */
  attachments: PageAttachment[];
  /** How much there is to read in them. */
  read: { files: number; read: number };
  signal: AbortSignal; onEvent: (e: PageEvent) => void;
  /** The caller already took the lock strictly (before storing the message); the turn only renews and releases it. */
  lockHeld?: boolean;
  /** Token returned by `takeLock`; when set, save verifies and clears it atomically inside `FOR UPDATE`. */
  lockToken?: Date;
  /** How long the model may work, when the request already spent part of its time limit; TURN_BUDGET_MS otherwise. */
  budgetMs?: number;
}, io: PageTurnIo = defaultIo): Promise<PageTurnOutcome> {
  const { deck, userId, message, turnId, replyContext, history, author, attachments, signal } = o;
  const budget = o.budgetMs ?? TURN_BUDGET_MS;
  const deadlineAt = io.clock.now() + budget;
  const deadline = io.clock.deadline(budget);
  /** What the model calls get: fires when the caller stops the turn or it runs out of time. */
  const modelSignal = AbortSignal.any([signal, deadline]);
  const busy = async (): Promise<PageTurnOutcome> => ({ status: "failed", message: busyMessage(await io.holder(deck.id, userId)) });
  const stopIfAborted = () => { if (signal.aborted) throw new Stop({ status: "aborted" }); };
  const stopIfStopped = () => {
    stopIfAborted();
    if (deadline.aborted) throw new Stop({ status: "failed", message: msg("timeout") });
  };
  const stopped = () => msg(signal.aborted ? "aborted" : "timeout");
  /** Logs a model call that threw, and returns what to throw on: a failure with its reason, unless the turn was stopped. */
  const failedCall = async (stage: "draft" | "rewrite" | "edit", started: number, e: unknown, chars?: number) => {
    const failure = modelSignal.aborted ? null : new AiFailure(describeAiError(e, { stage, deck: deck.id, afterMs: Date.now() - started, chars }));
    await log(stage, started, usageOfFailed(e), failure?.said ?? stopped());
    return failure ?? e;
  };
  const cost = noCost();
  /** `usage` as addCost takes it. */
  const log = (stage: string, started: number, usage: Usage | null | undefined, error?: Message, extra: Record<string, unknown> = {}, model?: null) => {
    addCost(cost, "text", usage, deck.id);
    return io.log({ orgId: deck.orgId, deckId: deck.id, userId, kind: "page", input: { stage, instruction: message, turn: turnId, ...extra }, model, usage, durationMs: Date.now() - started, status: error ? "failed" : "ok", error });
  };

  /** Reads one streamed document to its end; logs the call. */
  const written = async (stage: "draft" | "rewrite", parts: AsyncGenerator<string | StreamEnd>) => {
    const started = Date.now();
    let out = "";
    let end: StreamEnd | null = null;
    let reported = 0;
    try {
      for await (const part of parts) {
        if (modelSignal.aborted) break;
        if (typeof part !== "string") { end = part; break; }
        out += part;
        if (!reported || out.length - reported >= PROGRESS_STEP) { reported = out.length; o.onEvent({ type: "progress", chars: out.length }); }
      }
    } catch (e) {
      throw await failedCall(stage, started, e, out.length);
    }
    if (modelSignal.aborted) {
      await log(stage, started, end?.usage, stopped());
      stopIfStopped();
    }
    const html = extractDocument(out);
    const error = end?.stop === "refused" ? msg("ai.refused") : html ? undefined : msg(end?.stop === "truncated" ? "ai.tooBig" : "ai.incomplete");
    await log(stage, started, end?.usage, error);
    if (error || !html) throw new Stop({ status: "failed", message: error ?? msg("ai.incomplete") });
    const reply = pageReply(out);
    return { html, reply: reply.text, replyLang: reply.lang, lang: htmlLang(html) };
  };

  /**
   * The replacements applied to the current page, an answer-only reply, or null when the page must be rewritten.
   * No replacements at all on a patch is a rewrite too, unless the page still has pictures to draw: then the turn only draws them.
   * So is an answer cut off at its token limit: the replacements were too many to list.
   */
  const patched = async (current: string, knowledge: CardSelection) => {
    const started = Date.now();
    let answer: Awaited<ReturnType<typeof io.edit>>;
    try {
      answer = await io.edit({ html: current, pageId: deck.id, message, reply: replyContext, history, author, attachments, knowledge, signal: modelSignal });
    } catch (e) {
      const failure = await failedCall("edit", started, e);
      if (hitLengthLimit(e) && !modelSignal.aborted) return null;
      throw failure;
    }
    if (answer.mode === "answer") {
      const reply = answer.reply.trim();
      await log("edit", started, answer.usage, reply ? undefined : msg("ai.incomplete"), { mode: "answer" });
      if (!reply) throw new Stop({ status: "failed", message: msg("ai.incomplete") });
      return { kind: "answer" as const, reply, replyLang: answer.replyLang };
    }
    if (answer.mode === "rewrite" || (!answer.edits.length && !findSlots(current).some((s) => s.kind === "gen"))) {
      await log("edit", started, answer.usage, undefined, { mode: "rewrite" });
      return null;
    }
    const applied = applyEdits(current, answer.edits);
    const html = applied.ok ? extractDocument(applied.html) : null;
    await log("edit", started, answer.usage, undefined, { mode: "patch", edits: answer.edits.length, ...(applied.ok ? {} : { rejected: applied.reason }) });
    if (!html) return null;
    // a change to a part of the page names a language only by changing the one the document had
    const lang = htmlLang(html);
    return { kind: "patch" as const, html, reply: answer.reply, replyLang: answer.replyLang, lang: lang === htmlLang(current) ? null : lang };
  };

  // Strict: a turn already running for this same user (another tab, a double submit) also keeps this one out.
  if (!o.lockHeld && !(await io.acquire(deck.id, userId, { renew: false }))) return busy();
  try {
    stopIfAborted();
    const prepared = prepareSources(attachments);
    if (!prepared.ok) {
      await log("start", Date.now(), undefined, prepared.message, {}, null);
      return { status: "failed", message: prepared.message };
    }
    const low = await io.whyNotStart(userId, true);
    if (low) {
      await log("start", Date.now(), undefined, low, {}, null);
      return { status: "failed", message: low };
    }
    const current = await io.current(deck.id);
    const knowledge = selectCards(await io.cards(deck.orgId), { message, context: [deck.title, current?.html ?? "", ...prepared.files.map((a) => a.text)].join("\n"), cited: [] });
    const patch = current && await patched(current.html, knowledge);
    if (patch?.kind === "answer") {
      stopIfAborted();
      if (!o.lockToken && !(await io.acquire(deck.id, userId, { renew: true }))) return await busy();
      o.onEvent({ type: "saving" });
      try {
        await io.reply({ deckId: deck.id, slideIndex: null, reply: patch.reply, userId, lockToken: o.lockToken });
      } catch (e) {
        if (e instanceof TurnAborted) return { status: "aborted" };
        const reason = describeSaveError(e, { deck: deck.id });
        await log("save", Date.now(), undefined, reason);
        return { status: "failed", message: reason };
      }
      o.onEvent({ type: "reply", text: patch.reply });
      return { status: "replied", reply: patch.reply };
    }
    const result = current === null
      ? await written("draft", io.draft({ message, reply: replyContext, author, attachments, knowledge, signal: modelSignal }))
      : patch ?? await written("rewrite", io.rewrite({ html: current.html, message, reply: replyContext, history, author, attachments, knowledge, signal: modelSignal }));
    stopIfStopped();
    const text = pageText(result.html);
    const work = { ...o.read, wrote: patch ? newWords(text, pageText(current!.html)) : wordsIn(text).length };

    const generate = deadlineAt - io.clock.now() >= IMAGE_RESERVE_MS;
    // Images stop at the deadline too (unfinished ones stay placeholders), so the save still fits in the route's limit.
    const images = await io.resolveImages({ deck, userId, turnId, html: result.html, files: new Set(attachments.map((a) => a.id)), generate, signal: modelSignal,
      onProgress: (done, total) => o.onEvent({ type: "drawing", done, total }) });
    for (const usage of images.used) addCost(cost, "pictures", usage, deck.id);
    o.onEvent({ type: "images", generated: images.generated, leftover: images.leftover, failed: images.failed });
    stopIfAborted();
    const added = addedTextLang(result.replyLang, replyContext.uiLang);
    const reply = [result.reply || translate(added, "页面已更新。"), imageNote(images, added)].filter(Boolean).join("\n\n");
    const notices = wordingNotices(pageText(images.html), added);

    // A turn can outlast the lock's lifetime: renew it, and save nothing if someone else took the page meanwhile.
    // When `lockToken` is held, `io.save` verifies and clears it atomically under FOR UPDATE instead (renew would re-take a stopped lock).
    if (!o.lockToken && !(await io.acquire(deck.id, userId, { renew: true }))) return await busy();
    let saved: Awaited<ReturnType<typeof io.save>>;
    let receipt: Receipt | null = null;
    o.onEvent({ type: "saving" });
    try {
      saved = await io.save(deck, images.html, userId, message, current?.versionId ?? null, { text: reply, notices }, result.lang,
        async (tx) => { receipt = await io.charge(tx, { userId, turnId, kind: "page", cost, work }); },
        o.lockToken ? { userId, token: o.lockToken } : undefined);
    } catch (e) {
      if (e instanceof TurnAborted) return { status: "aborted" };
      const reason = describeSaveError(e, { deck: deck.id });
      await log("save", Date.now(), undefined, reason);
      return { status: "failed", message: reason };
    }
    o.onEvent({ type: "reply", text: reply });
    return { status: "saved", notices, versionId: saved.versionId, receipt };
  } catch (e) {
    if (signal.aborted) return { status: "aborted" };
    if (e instanceof Stop) return e.outcome;
    if (deadline.aborted) return { status: "failed", message: msg("timeout") };
    return { status: "failed", message: describeAiError(e, { stage: "page", deck: deck.id }) };
  } finally {
    await io.release(deck.id, userId, o.lockToken).catch((e) => logFailure("release page lock", e, { deck: deck.id }));
  }
}
