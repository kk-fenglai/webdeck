// Report storage: loading a deck's values, charts and source files, and saving one chat turn.
import { and, eq } from "drizzle-orm";
import type { DeckChart, DeckData, DeckValue } from "@webdeck/deck";
import { db, withTransaction, type Tx } from "@/lib/db";
import { deckCharts, deckMessages, deckSources, deckValues, deckVersions, decks, knowledgeFiles, type orgs } from "@/lib/db/schema";
import { wordingNotices } from "@/lib/ai/style-rules";
import { cardFacts } from "@/lib/knowledge/cards";
import { approvedCards, cardSheetFiles } from "@/lib/knowledge/load";
import { contentLang, htmlLang, slidesText } from "@/lib/content-lang";
import { coverTitle } from "@/lib/first-turn";
import { followOwnTitle, showNewName } from "@/lib/project-name";
import { recordEdit } from "@/lib/project-activity";
import { UserError } from "@/lib/errors";
import { translate, type Lang } from "@/lib/i18n/core";
import { keepVersion, replaceDraft, type DbExecutor } from "@/lib/publish";
import { markOf } from "./draft";
import { checkDerived } from "./derived";
import { mergeValues } from "./merge";
import { includesInternal } from "./internal-choice";
import { validateValues, type SourceFile } from "./sources";
import type { SlideReplacement } from "./attempts";
import type { Rejected } from "./stream";
import { assembleMarkdown, assembleReplacedSlides, carryReferencedValues, dedupeByKey, otherSlideNotices, pickCharts, reportSlides, turnNotices } from "./turn";
import { TurnAborted } from "@/lib/pages/lock";
import { msg } from "@/lib/i18n/errors";

type Deck = typeof decks.$inferSelect;
type Org = typeof orgs.$inferSelect;

export async function loadDeckData(deckId: string, exec: DbExecutor = db): Promise<DeckData> {
  const [values, charts] = await Promise.all([
    exec.select({ key: deckValues.key, data: deckValues.data }).from(deckValues).where(eq(deckValues.deckId, deckId)),
    exec.select({ key: deckCharts.key, data: deckCharts.data }).from(deckCharts).where(eq(deckCharts.deckId, deckId)),
  ]);
  return {
    values: Object.fromEntries(values.map((r) => [r.key, r.data])),
    charts: Object.fromEntries(charts.map((r) => [r.key, r.data])),
  };
}

/** Makes `data` the deck's values and charts, dropping every other one. Only replaceDraft calls it, which keeps the others first. */
export async function replaceDeckData(deckId: string, data: DeckData, exec: DbExecutor): Promise<void> {
  await exec.delete(deckValues).where(eq(deckValues.deckId, deckId));
  await exec.delete(deckCharts).where(eq(deckCharts.deckId, deckId));
  const values = Object.values(data.values).map((v) => ({ deckId, key: v.key, data: v }));
  const charts = Object.values(data.charts).map((c) => ({ deckId, key: c.key, data: c }));
  if (values.length) await exec.insert(deckValues).values(values);
  if (charts.length) await exec.insert(deckCharts).values(charts);
}

/** The files attached to this report (deck_sources), in the shape validateValues and the prompt expect. */
export async function loadSources(deckId: string): Promise<SourceFile[]> {
  const rows = await db
    .select({ id: knowledgeFiles.id, name: knowledgeFiles.name, kind: knowledgeFiles.kind, pages: knowledgeFiles.pages, sheets: knowledgeFiles.sheets, error: knowledgeFiles.error })
    .from(deckSources)
    .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId))
    .where(eq(deckSources.deckId, deckId))
    .orderBy(deckSources.addedAt);
  return rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, pages: r.pages.map((p) => ({ page: p.page, text: p.text })), sheets: r.sheets ?? null, withInternal: includesInternal(r.error, deckId) }));
}

/** Where the slide at `index` of `before` is in `now`, unchanged; null when it was changed, removed or cannot be told from another. */
function slideNow(before: string, now: string, index: number): number | null {
  const [was, is] = [reportSlides(before), reportSlides(now)];
  if (was.length === is.length) return is[index] === was[index] ? index : null;
  const found = is.flatMap((s, i) => (s === was[index] ? [i] : []));
  return found.length === 1 ? found[0] : null;
}

/**
 * Verifies and saves one finished AI turn in a single transaction: values are checked against the source files and
 * the reviewed product cards, merged into the deck_values read inside the transaction (so a manual edit made during
 * generation wins), values/charts are rewritten, the Markdown is assembled (slide scope replaces only that slide), a
 * version with the data snapshot is created and the assistant reply is stored.
 *
 * `deck` is the draft the AI was given. When what it was to replace has been changed since, the draft and its numbers
 * stay, what the AI wrote is kept as a version, and a notice says where.
 */
export async function saveTurn(opts: {
  deck: Deck; org: Org; userId: string; instruction: string; slideIndex: number | null;
  slides: string[];
  /** Targeted `<slide replace="N">` replacements (0-based `index`); when non-empty, only these slides are replaced. */
  replacements?: SlideReplacement[];
  values: DeckValue[]; charts: DeckChart[]; reply: string;
  /** The language the AI said the deck is written in; null when it named none. A turn on one slide leaves the deck's as it is. */
  lang: string | null;
  /** The language of the notices, which are read together with the reply. */
  noticeLang: Lang;
  /** <data> entries the stream parser rejected as malformed; reported as notices. */
  rejected: Rejected[];
  /** Everything the employee wrote in this conversation; a value without a source must appear in it. */
  userText: string;
  /** Pays for the turn in the transaction that saves it. */
  pay?: (tx: Tx) => Promise<unknown>;
  /** When set, verifies the turn still holds this lock token inside FOR UPDATE and clears it atomically on commit. */
  lockToken?: Date;
}): Promise<{ versionId: string; markdown: string; data: DeckData; notices: string[] }> {
  const { deck, org, userId, slideIndex } = opts;
  const targeted = Boolean(opts.replacements?.length);
  const scope = targeted || slideIndex !== null ? "slide" : "deck";
  const incomingValues = dedupeByKey(opts.values);
  const incomingCharts = dedupeByKey(opts.charts);
  const citedCards = [...new Set(incomingValues.flatMap((v) => (v.source?.kind === "card" ? [v.source.cardId] : [])))];
  const [sources, cards] = await Promise.all([loadSources(deck.id), citedCards.length ? approvedCards(org.id, citedCards) : []]);
  const cardFiles = await cardSheetFiles(org.id, [...new Set(cards.flatMap((c) => cardFacts(c).flatMap((f) => f.fileId ?? [])))]);

  let renamed = false;
  const saved = await withTransaction(async (tx) => {
    // Lock and re-read the deck: the lock on the page can run out before a turn does, and then others may save.
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh) throw new UserError(msg("slides.missing"));
    if (opts.lockToken && (fresh.lockedBy !== userId || fresh.lockedUntil?.getTime() !== opts.lockToken.getTime())) throw new TurnAborted();
    await opts.pay?.(tx);
    let replaces: boolean;
    let markdown: string;
    let at: number | null = null;
    if (targeted) {
      const mapped = opts.replacements!.map((r) => ({ index: slideNow(deck.markdown, fresh.markdown, r.index), markdown: r.markdown }));
      replaces = mapped.every((m) => m.index !== null);
      markdown = replaces
        ? assembleReplacedSlides(fresh.markdown, mapped.map((m) => ({ index: m.index!, markdown: m.markdown })))
        : assembleReplacedSlides(deck.markdown, opts.replacements!);
      if (replaces && mapped.length === 1) at = mapped[0].index!;
    } else {
      at = slideIndex === null ? null : slideNow(deck.markdown, fresh.markdown, slideIndex);
      replaces = slideIndex === null ? fresh.markdown === deck.markdown : at !== null;
      markdown = replaces ? assembleMarkdown(fresh.markdown, opts.slides, at) : assembleMarkdown(deck.markdown, opts.slides, slideIndex);
    }
    const [valueRows, chartRows] = await Promise.all([
      tx.select({ key: deckValues.key, data: deckValues.data }).from(deckValues).where(eq(deckValues.deckId, deck.id)).for("update"),
      tx.select({ key: deckCharts.key, data: deckCharts.data }).from(deckCharts).where(eq(deckCharts.deckId, deck.id)).for("update"),
    ]);
    const current = Object.fromEntries(valueRows.map((r) => [r.key, r.data]));
    const currentCharts = Object.fromEntries(chartRows.map((r) => [r.key, r.data]));
    const checked = checkDerived(incomingValues, current);
    const validation = validateValues(checked.values, sources, opts.userText, cards, cardFiles, current);
    const charts = pickCharts(currentCharts, incomingCharts, markdown, scope);
    const carried = scope === "deck" ? carryReferencedValues(current, validation.values, markdown, Object.values(charts)) : [];
    const merged = mergeValues(current, [...carried, ...validation.values], { scope });
    const data: DeckData = { values: merged.values, charts };

    if (!replaces) {
      const kept = await keepVersion(fresh, org, markdown, userId, "kept:ai", data, tx);
      const notices = [translate(opts.noticeLang, "AI 写的时候，这份内容在别处改过，所以没有换掉现在的内容。AI 写的存成了第 {n} 版，在「更多 → 版本」里可以查到，也可以换上。", { n: kept.version })];
      await tx.insert(deckMessages).values({ deckId: deck.id, userId: null, role: "assistant", content: opts.reply, slideIndex, notices });
      if (opts.lockToken) await tx.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, deck.id));
      return { versionId: kept.id, markdown: fresh.markdown, data: { values: current, charts: currentCharts }, notices };
    }
    const lang = scope === "slide" ? fresh.lang : opts.lang ?? contentLang(slidesText(markdown), fresh.lang);
    const title = await followOwnTitle(tx, fresh, coverTitle(markdown));
    renamed = title !== fresh.title;
    const { version } = await replaceDraft(fresh, org, userId, "kept:before-ai", { markdown, data, note: opts.instruction.slice(0, 200), as: { title, lang } }, tx);

    const labels = Object.fromEntries([...Object.values(current), ...incomingValues].map((v) => [v.key, v.label]));
    const written = targeted ? 1 : opts.slides.filter((x) => x.trim()).length;
    const shared = at === null ? [] : otherSlideNotices({
      slides: reportSlides(markdown), written: [at, at + written], before: { values: current, charts: currentCharts }, after: data,
    }, opts.noticeLang);
    const writtenText = targeted
      ? assembleMarkdown("", opts.replacements!.map((r) => r.markdown), null)
      : scope === "deck" ? markdown : assembleMarkdown("", opts.slides, null);
    const notices = [...turnNotices({
      labels,
      dropped: [...opts.rejected, ...validation.dropped],
      // A correction to a manually edited value was not applied; sourceChanged reports it instead.
      corrected: validation.corrected.filter((c) => !current[c.key]?.edited),
      sourceChanged: merged.sourceChanged,
      mismatched: checked.mismatched,
    }, opts.noticeLang), ...wordingNotices(slidesText(writtenText), opts.noticeLang), ...shared];
    await tx.insert(deckMessages).values({ deckId: deck.id, userId: null, role: "assistant", content: opts.reply, slideIndex, notices: notices.length ? notices : null });
    if (opts.lockToken) await tx.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, deck.id));
    return { versionId: version.id, markdown, data, notices };
  });
  if (renamed) showNewName();
  await recordEdit(userId, deck.id);
  return saved;
}

/** Stores the AI's answer to a message that asked for no change it could make: the conversation goes on, no version is made. */
export async function saveReply(opts: { deckId: string; slideIndex: number | null; reply: string; userId?: string; lockToken?: Date }): Promise<void> {
  await withTransaction(async (tx) => {
    if (opts.lockToken && opts.userId) {
      const [fresh] = await tx.select({ lockedBy: decks.lockedBy, lockedUntil: decks.lockedUntil }).from(decks).where(eq(decks.id, opts.deckId)).for("update");
      if (!fresh || fresh.lockedBy !== opts.userId || fresh.lockedUntil?.getTime() !== opts.lockToken.getTime()) throw new TurnAborted();
      await tx.update(decks).set({ lockedBy: null, lockedUntil: null }).where(eq(decks.id, opts.deckId));
    }
    await tx.insert(deckMessages).values({ deckId: opts.deckId, userId: null, role: "assistant", content: opts.reply, slideIndex: opts.slideIndex });
  });
}

/**
 * Makes an earlier version the draft again, as the newest version: its Markdown and the values and charts it was saved
 * with, since later turns drop the ones they no longer use. Null when the deck has no such version. `base` marks the
 * draft the person was looking at; another one is not replaced. `version` is the one it becomes,
 * `before` the one that holds what was replaced.
 */
export async function restoreVersion(deckId: string, org: Org, userId: string, version: number, base: string): Promise<{ markdown: string; data: DeckData; version: number; before: number | null } | null> {
  const restored = await withTransaction(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deckId)).for("update");
    const [old] = await tx.select({ markdown: deckVersions.markdown, data: deckVersions.data, html: deckVersions.html }).from(deckVersions)
      .where(and(eq(deckVersions.deckId, deckId), eq(deckVersions.version, version))).limit(1);
    if (!fresh || !old) return null;
    if (markOf(fresh.markdown) !== base) throw new UserError(msg("slides.changed"));
    const data = old.data ?? (await loadDeckData(deckId, tx));
    const title = await followOwnTitle(tx, fresh, coverTitle(old.markdown));
    const { version: saved, before } = await replaceDraft(fresh, org, userId, "kept:before-restore", { markdown: old.markdown, data, note: `回退到第 ${version} 版`, as: { title, lang: htmlLang(old.html) ?? fresh.lang } }, tx);
    return { markdown: old.markdown, data, version: saved.version, before };
  });
  if (restored) await recordEdit(userId, deckId);
  return restored;
}
