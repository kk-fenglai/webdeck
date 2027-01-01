// What the Claude connector does to a member's pages. Every function acts as the member the access token belongs to,
// and only ever sees the pages that member created.
import { randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { isThemeSlug, parseTheme, type DeckData } from "@webdeck/deck";
import { receiptsIn } from "@/lib/charging";
import { receiptText } from "@/lib/receipt";
import { addDeck } from "@/lib/account-limits";
import { nameByPerson } from "@/lib/project-name";
import { recordEdit } from "@/lib/project-activity";
import { db, withTransaction } from "@/lib/db";
import { deckMessages, deckSources, decks, generations, knowledgeFiles, publications } from "@/lib/db/schema";
import { wordingNotices } from "@/lib/ai/style-rules";
import type { Membership } from "@/lib/tenant";
import type { DeckKind } from "@/lib/kinds";
import { createPageVersion, currentPageVersion, replaceDraft } from "@/lib/publish";
import { closedReason } from "@/lib/gate";
import { acquireLock, lockState, releaseLock } from "@/lib/pages/lock";
import { CommitUnknown, turnedDown } from "@/lib/errors";
import { translate } from "@/lib/i18n/core";
import { langLabel } from "@/lib/langs";
import { isRunning } from "@/lib/slides/running";
import { deleteSpaceDeck } from "@/lib/slides/delete";
import { internalColumnsOf } from "@/lib/slides/internal-choice";
import { dataForAi } from "@/lib/slides/removed";
import { loadDeckData } from "@/lib/slides/store";
import { assembleMarkdown, reportSlides } from "@/lib/slides/turn";
import { publishReportAs, PublishRefused } from "@/lib/slides/publishing";
import { contentLang, firstLang, htmlLang, langCode, pageText, slidesText } from "@/lib/content-lang";
import { studioUrl } from "@/lib/studio-url";
import { appUrl, shareUrl } from "@/lib/urls";
import { ConnectorError, contentProblem, freePageHtml, mergeData, type ChartInput, type ValueInput } from "./content";
import { GENERATION_START, INTERRUPTED, turnState, type TurnState } from "./limits";
import { isSiteProblem, saidNow, sentence } from "@/lib/i18n/errors";
import { aiState } from "@/lib/ai/client";

type Deck = typeof decks.$inferSelect;

/** The "notices" of a tool's answer about a page whose readers see `text`; left out when there are none. */
const noticesOf = (text: string) => {
  const notices = wordingNotices(text, "en");
  return notices.length ? { notices } : {};
};

const VERSION_NOTE = "来自 Claude";
/** Where a person sees and adds money. */
export const balanceUrl = () => appUrl("/settings/balance");
const revisionOf = (deck: { updatedAt: Date }) => deck.updatedAt.toISOString();
const mine = (m: Membership) => and(eq(decks.orgId, m.org.id), eq(decks.ownerId, m.user.id));
/** A limit's reason, given back to the caller; the website finds it in its own words in `cause`. */
export const refusal = (e: unknown): never => { throw turnedDown(e) ? new ConnectorError(sentence("en", e.said), { cause: e }) : e; };
/** The run-log kind of a page's AI turns. */
export const logKind = (kind: DeckKind) => (kind === "page" ? "page" : "report"); // kind-audit:ok

async function own(m: Membership, id: string) {
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, String(id)), mine(m))).limit(1);
  if (!deck) throw new ConnectorError("No page with this id among the pages you created. Call list_pages to see them.");
  return deck;
}

/**
 * Whether an AI turn holds the page now. The lock lives in the database, so this holds whichever server instance is
 * writing; the in-process mark covers a turn here that outlasted its lock.
 */
const busy = (deck: Pick<Deck, "id" | "lockedBy" | "lockedUntil">) => isRunning(deck.id) || lockState(deck, "", new Date()) !== "free";
const STILL_WRITING = "Allpage is still writing this page. Wait until read_page reports the status \"ready\", then read it and make your change.";

const liveLink = async (deckId: string) => {
  const [pub] = await db.select().from(publications).where(and(eq(publications.deckId, deckId), isNull(publications.revokedAt))).limit(1);
  return pub && !closedReason(pub) ? pub : null;
};

export async function listPages(m: Membership) {
  const rows = await db.select({ id: decks.id, kind: decks.kind, title: decks.title, updatedAt: decks.updatedAt, slug: publications.slug, revokedAt: publications.revokedAt, expiresAt: publications.expiresAt })
    .from(decks).leftJoin(publications, eq(publications.deckId, decks.id)).where(mine(m)).orderBy(desc(decks.updatedAt)).limit(100);
  return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, updated_at: r.updatedAt.toISOString(), public_url: r.slug && !closedReason(r) ? shareUrl(r.slug) : null }));
}

/** Whether the page's last AI turn is being written, was saved, failed and why, or was interrupted and is to be resumed. */
async function lastTurn(deck: Deck): Promise<TurnState | { status: "resume" }> {
  const [last] = await db.select({ role: deckMessages.role, createdAt: deckMessages.createdAt }).from(deckMessages)
    .where(eq(deckMessages.deckId, deck.id)).orderBy(desc(deckMessages.createdAt)).limit(1);
  const running = busy(deck);
  if (last?.role !== "user" || running) return turnState({ lastRole: last?.role ?? null, running, failure: null, attempts: 0 });
  const since = and(eq(generations.deckId, deck.id), eq(generations.kind, logKind(deck.kind)), gte(generations.createdAt, last.createdAt));
  const [[run], [started]] = await Promise.all([
    db.select({ error: generations.error }).from(generations).where(and(since, eq(generations.status, "failed"))).orderBy(desc(generations.createdAt)).limit(1),
    db.select({ n: count() }).from(generations).where(and(since, sql`${generations.input}->>'stage' = ${GENERATION_START}`)),
  ]);
  return turnState({ lastRole: "user", running: false, failure: run?.error ? sentence("en", isSiteProblem(run.error) ? saidNow(run.error, await aiState()) : run.error) : null, attempts: started?.n ?? 0 });
}

const sourcesOf = async (deckId: string) => {
  const [internal, rows] = await Promise.all([internalColumnsOf(deckId), db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name, status: knowledgeFiles.status, error: knowledgeFiles.error, url: knowledgeFiles.sourceUrl })
    .from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deckId)).orderBy(deckSources.addedAt)]);
  return rows.map((f) => ({ id: f.id, name: f.name, ...(f.url ? { url: f.url } : {}), ...(f.status === "failed" ? { read: false, error: f.error && sentence("en", f.error) } : { read: true }), ...(internal[f.id] ? { internal_columns: internal[f.id].columns, internal_columns_included: internal[f.id].included } : {}) }));
};

/**
 * Restarts an interrupted generation. Resolves to whether it is being written again; false when there was nothing
 * to restart it from.
 */
export type Resume = (deck: Deck) => Promise<boolean>;

const WITHHELD_NOTE = "These values and charts came from a file that was removed from the page, so they are not shown. They still work where the slides use them: keep those references as they are, and do not use them anywhere else.";

const JUST_PAID_MS = 60 * 60_000;
/** What the user's last writing by Allpage's AI in this page cost, in words for them, while it is news. */
async function lastPaid(m: Membership, deckId: string): Promise<string | null> {
  const [last] = await db.select({ id: deckMessages.id, createdAt: deckMessages.createdAt }).from(deckMessages)
    .where(and(eq(deckMessages.deckId, deckId), eq(deckMessages.role, "user"))).orderBy(desc(deckMessages.createdAt)).limit(1);
  if (!last || Date.now() - last.createdAt.getTime() > JUST_PAID_MS) return null;
  const receipt = (await receiptsIn(deckId, m.user.id)).get(last.id);
  return receipt ? receiptText(receipt, "en") : null;
}

/** One page as read_page returns it: slides with their values and charts, or a Free page's HTML. */
export async function readPage(m: Membership, id: string, resume: Resume) {
  const deck = await own(m, id);
  const last = await lastTurn(deck);
  const turn: TurnState = last.status !== "resume" ? last
    : (await resume(deck)) ? { status: "generating" } : { status: "failed", error: INTERRUPTED };
  const [pub, sources] = await Promise.all([liveLink(deck.id), sourcesOf(deck.id)]);
  const paid = turn.status === "ready" ? await lastPaid(m, deck.id) : null;
  const head = { id: deck.id, kind: deck.kind, title: deck.title, ...turn, ...(paid ? { paid } : {}) };
  const tail = { revision: revisionOf(deck), studio_url: studioUrl(deck), public_url: pub ? shareUrl(pub.slug) : null };
  if (deck.kind === "page") {
    const html = (await currentPageVersion(deck.id))?.html ?? null;
    return { ...head, ...tail, ...noticesOf(pageText(html ?? "")), html, sources };
  }
  const data = dataForAi(await loadDeckData(deck.id), sources);
  return {
    ...head, theme: deck.theme, ...tail, ...noticesOf(slidesText(deck.markdown)),
    slides: reportSlides(deck.markdown),
    values: data.values.map((v) => ({ key: v.key, label: v.label, value: v.value, unit: v.unit, derived: v.source?.kind === "derived" ? { op: v.source.op, of: v.source.of } : undefined })),
    charts: data.charts,
    ...(data.withheld.length ? { withheld: data.withheld, withheld_note: WITHHELD_NOTE } : {}),
    sources,
  };
}

type Content = { slides?: string[]; values?: ValueInput[]; charts?: ChartInput[] };

/** Saves checked content as a new version of the deck, inside `tx`, under the name, theme and language in `as`. Nothing is written when the content has a problem. */
async function save(tx: Parameters<Parameters<typeof withTransaction>[0]>[0], m: Membership, deck: Deck, markdown: string, data: DeckData, as?: Pick<Deck, "title" | "theme" | "lang">) {
  const problem = contentProblem(reportSlides(markdown), data);
  if (problem) throw new ConnectorError(problem);
  await replaceDraft(deck, m.org, m.user.id, "kept:before-ai", { markdown, data, note: VERSION_NOTE, as }, tx);
  const [saved] = await tx.select({ updatedAt: decks.updatedAt }).from(decks).where(eq(decks.id, deck.id)).limit(1);
  return revisionOf(saved);
}

const theme = (slug: string | undefined, fallback: string) => {
  if (slug === undefined) return parseTheme(fallback);
  if (!isThemeSlug(slug)) throw new ConnectorError(`Unknown theme "${slug}". The themes are listed in this server's instructions.`);
  return slug;
};

const pageTitle = (title: unknown) => {
  const t = String(title ?? "").trim().slice(0, 120);
  if (!t) throw new ConnectorError("A page needs a title.");
  return t;
};

/** What only slides take; a Free page refuses each by name, so the caller learns which kind it was talking to. */
const SLIDES_ONLY = ["slides", "slide", "values", "charts", "theme"] as const;
function refuseSlidesOnly(input: Partial<Record<(typeof SLIDES_ONLY)[number], unknown>>) {
  const given = SLIDES_ONLY.filter((k) => input[k] !== undefined);
  if (given.length) throw new ConnectorError(`A Free page is one HTML document with its own design: it takes "html", not ${given.map((k) => `"${k}"`).join(", ")}. Those belong to slides (kind "slides").`);
}

export type CreateInput = { kind?: DeckKind; title: string; html?: string; theme?: string; lang?: string } & Content;

/** For a page whose saving was cut off at the commit: it may be there, so it stays, and whoever asked learns where to look instead of making a second one. */
const unsureOf = (deck: { id: string; kind: DeckKind }) => (e: unknown): never => {
  if (!(e instanceof CommitUnknown)) throw e;
  throw new ConnectorError(`Allpage can't tell whether this page was saved. Do not create it again yet: call read_page with the id ${deck.id} first (its studio page is ${studioUrl(deck)}). If there is no such page, nothing was saved and you can create it. If its "html" is null, the page is there without its content: send the document with update_page. Otherwise it was saved.`, { cause: e });
};

/** `note` says in the page's history where a Free page came from. `auto`: nobody chose its title. */
export async function createPage(m: Membership, input: CreateInput, { note = VERSION_NOTE, auto = false } = {}) {
  const title = pageTitle(input.title), id = randomUUID();
  if (input.kind === "page") {
    refuseSlidesOnly(input);
    if (input.html === undefined) throw new ConnectorError('A Free page needs its HTML document in "html".');
    const html = freePageHtml(input.html);
    const lang = langCode(input.lang) ?? htmlLang(html) ?? firstLang(pageText(html), title);
    const unsure = unsureOf({ id, kind: "page" });
    const deck = await withTransaction((tx) => addDeck(tx, {
      id, orgId: m.org.id, ownerId: m.user.id, kind: "page", departmentId: null, period: null, title,
      lang, theme: parseTheme(m.org.settings.defaultTheme ?? ""), markdown: "",
    }, { auto })).catch(unsure).catch(refusal);
    try {
      await createPageVersion(deck, html, m.user.id, note, null, undefined, lang);
    } catch (e) {
      if (e instanceof CommitUnknown) unsure(e);
      await db.delete(decks).where(eq(decks.id, deck.id));
      throw e;
    }
    const [saved] = await db.select({ updatedAt: decks.updatedAt }).from(decks).where(eq(decks.id, deck.id)).limit(1);
    return { id: deck.id, kind: deck.kind, revision: revisionOf(saved), studio_url: studioUrl(deck), ...noticesOf(pageText(html)) };
  }
  if (input.html !== undefined) throw new ConnectorError('Slides take "slides", not "html". For a page written as one HTML document, pass kind "page".');
  const slides = (input.slides ?? []).map((s) => s.trim()).filter(Boolean);
  if (!slides.length) throw new ConnectorError('Slides need at least one slide in "slides".');
  const data = mergeData({ values: {}, charts: {} }, input.values, input.charts);
  const markdown = assembleMarkdown("", slides, null);
  const created = await withTransaction(async (tx) => {
    const deck = await addDeck(tx, {
      id, orgId: m.org.id, ownerId: m.user.id, kind: "slides", departmentId: null, period: null, title,
      lang: langCode(input.lang) ?? firstLang(slidesText(markdown), title), theme: theme(input.theme, m.org.settings.defaultTheme ?? ""), markdown: "",
    }).catch(refusal);
    const revision = await save(tx, m, deck, markdown, data);
    return { id: deck.id, kind: deck.kind, revision, studio_url: studioUrl(deck), ...noticesOf(slidesText(markdown)) };
  }).catch(unsureOf({ id, kind: "slides" }));
  await recordEdit(m.user.id, created.id);
  return created;
}

export type UpdateInput = { id: string; revision: string; title?: string; html?: string; theme?: string; slide?: { number: number; markdown: string } } & Content;

/** `text` is what readers of the changed page see; left out when only its title changed. */
const changedNote = async (deck: Deck, revision: string, text = "") => {
  const pub = await liveLink(deck.id);
  return {
    id: deck.id, kind: deck.kind, revision, studio_url: studioUrl(deck), ...noticesOf(text),
    ...(pub ? { note: `The public link ${shareUrl(pub.slug)} still shows the version published earlier. Tell the user; it updates only when they ask you to publish again.` } : {}),
  };
};
const STALE = "The page changed after you read it. Call read_page again and redo your change on what it returns.";

export async function updatePage(m: Membership, input: UpdateInput) {
  const deck = await own(m, input.id);
  if (busy(deck)) throw new ConnectorError(STILL_WRITING);
  return deck.kind === "page" ? updateFreePage(m, deck, input) : updateSlides(m, deck, input);
}

/** A Free page changes under its edit lock, like a studio turn, so it cannot land in the middle of one. */
async function updateFreePage(m: Membership, deck: Deck, input: UpdateInput) {
  refuseSlidesOnly(input);
  const title = input.title === undefined ? undefined : pageTitle(input.title);
  const html = input.html === undefined ? undefined : freePageHtml(input.html);
  if (!(await acquireLock(deck.id, m.user.id, { renew: false }))) throw new ConnectorError(STILL_WRITING);
  try {
    const [fresh] = await db.select().from(decks).where(eq(decks.id, deck.id)).limit(1);
    if (!fresh || revisionOf(fresh) !== input.revision) throw new ConnectorError(STALE);
    // the version first: a rename must not be kept when the save it came with fails
    if (html !== undefined) await createPageVersion(fresh, html, m.user.id, VERSION_NOTE, fresh.currentVersionId).catch((e) => { throw turnedDown(e) ? new ConnectorError(`Nothing was saved: ${sentence("en", e.said)}`) : e; });
    if (title !== undefined) await withTransaction(async (tx) => {
      await nameByPerson(tx, deck.id, title);
      await tx.update(decks).set({ updatedAt: new Date() }).where(eq(decks.id, deck.id));
    });
  } finally {
    await releaseLock(deck.id, m.user.id);
  }
  if (title !== undefined) await recordEdit(m.user.id, deck.id);
  const [saved] = await db.select({ updatedAt: decks.updatedAt }).from(decks).where(eq(decks.id, deck.id)).limit(1);
  return changedNote(deck, revisionOf(saved), html && pageText(html));
}

async function updateSlides(m: Membership, deck: Deck, input: UpdateInput) {
  if (input.html !== undefined) throw new ConnectorError('This page is slides: change it with "slides" or "slide", not "html".');
  if (input.slides && !input.slides.some((s) => s.trim())) throw new ConnectorError("A page needs at least one slide.");
  if (input.slides && input.slide) throw new ConnectorError('Give either "slides" (the whole page) or "slide" (one slide), not both.');
  const { revision, markdown } = await withTransaction(async (tx) => {
    const [fresh] = await tx.select().from(decks).where(eq(decks.id, deck.id)).for("update");
    if (!fresh || revisionOf(fresh) !== input.revision) throw new ConnectorError(STALE);
    // a turn may have begun since updatePage looked
    if (busy(fresh)) throw new ConnectorError(STILL_WRITING);
    const count = reportSlides(fresh.markdown).length;
    if (input.slide && !(Number.isInteger(input.slide.number) && input.slide.number >= 1 && input.slide.number <= count)) throw new ConnectorError(`The page has ${count} slides; there is no slide ${input.slide.number}.`);
    const markdown = input.slides ? assembleMarkdown(fresh.markdown, input.slides.map((s) => s.trim()), null)
      : input.slide ? assembleMarkdown(fresh.markdown, [input.slide.markdown.trim()], input.slide.number - 1)
      : fresh.markdown;
    const data = mergeData(await loadDeckData(deck.id, tx), input.values, input.charts);
    const title = input.title === undefined ? fresh.title : pageTitle(input.title);
    const next = { title, theme: theme(input.theme, fresh.theme), lang: contentLang(slidesText(markdown), fresh.lang) };
    await tx.update(decks).set({ theme: next.theme }).where(eq(decks.id, deck.id));
    if (input.title !== undefined) await nameByPerson(tx, deck.id, title);
    return { revision: await save(tx, m, fresh, markdown, data, next), markdown };
  });
  await recordEdit(m.user.id, deck.id);
  return changedNote(deck, revision, slidesText(markdown));
}

/** Deletes one of the caller's own pages, with its versions, files only it used, and its public link. */
export async function deletePage(m: Membership, id: string) {
  const deck = await own(m, id);
  if (busy(deck)) throw new ConnectorError("Allpage is still writing this page. Wait until read_page reports the status \"ready\" or \"failed\", then delete it.");
  const pub = await liveLink(deck.id);
  await deleteSpaceDeck(m.org.id, deck.id);
  return { id: deck.id, kind: deck.kind, title: deck.title, deleted: true, ...(pub ? { note: `Its public link ${shareUrl(pub.slug)} no longer opens.` } : {}) };
}

export async function publishPage(m: Membership, id: string) {
  const deck = await own(m, id);
  const { pub, outdated: { kept, off } } = await publishReportAs(m.user.id, m.org, deck).catch((e) => { throw e instanceof PublishRefused ? new ConnectorError(sentence("en", e.said)) : e; });
  const [now] = await db.select({ updatedAt: decks.updatedAt }).from(decks).where(eq(decks.id, deck.id)).limit(1);
  // publishing touches the page, so the revision Claude holds is renewed here rather than by another read
  const said = (key: string, langs: string[]) => (langs.length ? [translate("en", key, { langs: langs.map(langLabel).join(", ") })] : []);
  const expired = closedReason(pub) === "expired";
  const notes = [
    ...(expired ? ["This link has expired. Readers cannot open it until its expiry date is cleared or moved in the studio."] : []),
    ...said("{langs} 的译文还是旧的，客户会继续看到上次发布的那一页，文字和数字都不会变，里面可能有你后来删掉的内容。可以先到「多语言」重新翻译。", kept),
    ...said("{langs} 的译文是旧的，这次不会上线。请先到「多语言」重新翻译。", off),
  ];
  return {
    id: deck.id, public_url: shareUrl(pub.slug), version: pub.version, revision: revisionOf(now),
    ...(expired ? { expired: true } : {}),
    ...(kept.length || off.length ? { languages: { still_old_page: kept, not_live: off } } : {}),
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
}
