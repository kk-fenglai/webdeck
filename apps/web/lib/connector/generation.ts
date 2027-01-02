// Having Allpage's own model write a page for a connector caller: the files it uploads beforehand, and the
// generation that goes on after the call has been answered.
import { and, desc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { isThemeSlug, parseTheme } from "@webdeck/deck";
import { alertAccount } from "@/lib/account-alerts";
import { addDeck, countUse } from "@/lib/account-limits";
import { isUserActiveForShare, isUserSuspended } from "@/lib/account-status";
import { db, withTransaction, type Tx } from "@/lib/db";
import { deckMessages, deckSources, decks, generations, knowledgeFiles, users } from "@/lib/db/schema";
import type { Membership } from "@/lib/tenant";
import type { DeckKind } from "@/lib/kinds";
import { authorOf } from "@/lib/author";
import { whyNotStart } from "@/lib/charging";
import { aiConfigured, logRun } from "@/lib/ai/client";
import { readUpload } from "@/lib/ai/vision";
import { describeFailure, describeReadError, logFailure, pointsNowhere, UserError } from "@/lib/errors";
import { MAX_FILE_BYTES } from "@/lib/extract/text";
import { inTurn, NotBegun, type Begin, type Line } from "@/lib/extract/turn";
import { fetchUrl } from "@/lib/extract/url";
import { parseLang } from "@/lib/i18n/core";
import { pageLang, provisionalTitle } from "@/lib/first-turn";
import { nextLockUntil, releaseLock, takeLock } from "@/lib/pages/lock";
import { runPageTurn } from "@/lib/pages/run-page-turn";
import { watchTurnStop } from "@/lib/pages/turn-stop";
import { runTurn } from "@/lib/slides/run-turn";
import { markRunning } from "@/lib/slides/running";
import { chooseInternal } from "@/lib/slides/internal-choice";
import { internalNames } from "@/lib/slides/withheld";
import { pageAttachments, readOf } from "@/lib/slides/source-text";
import { loadSources } from "@/lib/slides/store";
import { putObject } from "@/lib/storage";
import { dropUpload } from "@/lib/uploads";
import { newKey } from "@/lib/upload-ticket";
import { freePlaces, saveInBatch, type Batch } from "@/lib/connect/files";
import { ConnectorError } from "./content";
import { studioUrl } from "@/lib/studio-url";
import { balanceUrl, logKind, refusal } from "./pages";
import { filesNotYours, GENERATION_START, MAX_ATTEMPTS, MAX_SOURCES, resumable } from "./limits";
import { msg, sentence, SITE_PROBLEM, type Message } from "@/lib/i18n/errors";
import { deadline, timeLeft, TURN_BUDGET_MS } from "@/lib/time-budget";

/** The member a request speaks for, and what it came with: an access token, a connection of an app they signed in to, or the note that lets files into one batch of such an app. */
export type Caller = Membership & { tokenId?: string; connectionId?: string; batch?: Batch };
/** Schedules work for after the call has been answered. The route passes Next's `after`. */
export type Later = (work: () => Promise<void>) => void;

/** Reading a file or a URL holds it in memory, so the connector reads one at a time across all callers. */
const line: Line = { busy: false, waiting: [] };
export const reading = <T>(work: (begin: Begin) => Promise<T>, begin?: Begin) => inTurn(line, work, begin);

/** How often a caller should ask whether the page is written. */
export const POLL = "Generating takes from half a minute to a few minutes. Call read_page with this id every 15 seconds until its status is \"ready\" or \"failed\"; do not poll faster, and stop after 10 minutes.";

/** Goes with the names of internal columns wherever the connector reports them. */
export const INTERNAL_NOTE = "These columns or lines look internal to the company. Allpage leaves them out of what its model reads unless generate_page is called with include_internal_columns true. Tell the user which ones they are, and include them only when the user asks for them.";

/** An upload that was not kept, with the HTTP status that says why. `said` is the reason for a person, where the message is for an app. */
export class UploadRefused extends Error {
  constructor(readonly status: number, message: string, readonly said?: Message) { super(message); }
}

const batchFull = () => new UploadRefused(409, `This upload already has ${MAX_SOURCES} files, which is as many as one page takes. Nothing more is taken.`, msg("upload.full", { n: MAX_SOURCES }));

type Deck = typeof decks.$inferSelect;
type Read = Awaited<ReturnType<typeof readUpload>>;

type Bytes = { name: string; mime: string | null; data: Uint8Array };

/** Records a read file as a source; `key` is where it is already stored, else it is stored now. */
async function keepFile(m: Caller, f: Bytes & { sourceUrl?: string; key?: string }, read: Read) {
  const key = f.key ?? newKey(m.org.id, f.name);
  const storedHere = !f.key;
  if (storedHere) await putObject(key, f.data, f.mime ?? undefined);
  const file: typeof knowledgeFiles.$inferInsert = {
    orgId: m.org.id, name: f.name, kind: read.kind, mime: f.mime, size: f.data.byteLength, storageKey: key, sourceUrl: f.sourceUrl ?? null,
    pages: read.pages, pageCount: read.pages.length, sheets: read.sheets, purpose: "report", status: "uploaded", uploadedBy: m.user.id, // kind-audit:ok
  };
  let row: typeof knowledgeFiles.$inferSelect | undefined;
  try {
    row = await withTransaction(async (tx) => {
      if (!(await isUserActiveForShare(tx, m.user.id))) throw new UploadRefused(401, "Account suspended.");
      return m.batch ? await saveInBatch(m.batch.id, file, tx) : (await tx.insert(knowledgeFiles).values(file).returning())[0];
    });
  } catch (e) {
    if (storedHere) await dropUpload(key);
    throw e;
  }
  if (!row) {
    if (storedHere) await dropUpload(key);
    throw batchFull();
  }
  return row;
}

/**
 * Reads an uploaded file the way the site does and keeps it for a later generate_page. A file that cannot be
 * read is not kept, and the reason is the refusal. Throws NotBegun when it is too late to begin.
 */
export async function keepUpload(m: Caller, f: Bytes & { key?: string }, begin: Begin) {
  const data = f.data;
  if (data.byteLength === 0) throw new UploadRefused(400, "The file is empty.");
  if (data.byteLength > MAX_FILE_BYTES) throw new UploadRefused(413, "The file is over 50 MB.");
  if (m.batch && !(await freePlaces(m.batch.id)).length) throw batchFull(); // before the reading, which costs the most
  let read: Read;
  try {
    read = await readUpload(data, f.name, { orgId: m.org.id, userId: m.user.id }, begin);
  } catch (e) {
    if (e instanceof NotBegun) throw e;
    const why = describeFailure(e, msg("read.internal"), { stage: "read upload" });
    throw new UploadRefused(422, `Allpage could not read this file: ${sentence("en", why)}`, why);
  }
  const row = await keepFile(m, f, read);
  const internal = internalNames(row.sheets);
  return { file_id: row.id, name: row.name, kind: row.kind, pages: row.pageCount, ...(internal.length ? { internal_columns: internal, note: INTERNAL_NOTE } : {}) };
}

/** What a URL points at, kept as a source. A URL that cannot be fetched or read is kept as a failed source with the reason, as a failed upload is in the studio. */
async function keepUrl(m: Membership, url: string): Promise<string> {
  try {
    const got = await fetchUrl(url);
    if (got.is === "file") return (await keepFile(m, { ...got, sourceUrl: url }, await readUpload(got.data, got.name, { orgId: m.org.id, userId: m.user.id }))).id;
    if (!got.pages.length) throw new UserError(msg("url.noText"));
    const [row] = await db.insert(knowledgeFiles).values({
      orgId: m.org.id, name: got.title.slice(0, 120) || url, kind: "url", sourceUrl: url, size: got.pages.reduce((n, p) => n + p.text.length, 0),
      pages: got.pages, pageCount: got.pages.length, purpose: "report", uploadedBy: m.user.id, // kind-audit:ok
    }).returning();
    return row.id;
  } catch (e) {
    const [row] = await db.insert(knowledgeFiles).values({
      orgId: m.org.id, name: url.slice(0, 120), kind: "url", sourceUrl: url, purpose: "report", status: "failed", error: describeReadError(e, { stage: "read url" }), uploadedBy: m.user.id, // kind-audit:ok
    }).returning();
    return row.id;
  }
}

export type GenerateInput = {
  user_agreed?: boolean; instruction: string; title?: string; kind?: DeckKind; text?: string; urls?: string[]; file_ids?: string[]; mode?: "read" | "present"; theme?: string; include_internal_columns?: boolean;
};

/** Allpage's writing costs money, so the server asks for the user's yes itself and does not count on the caller having read the instructions. */
const NOT_AGREED = 'Nothing was written: Allpage\'s AI writing is a paid feature, and this call does not say that the user agreed to it. Write the page yourself with create_page, which is free. If Allpage\'s AI would clearly do better here, tell the user that it is paid and ask once; call generate_page with "user_agreed": true only after they say yes.';

/** What one generate_page run needs, as its start is logged: a resumed run reads it back from there. */
type Request = { messageId: string; instruction: string; text: string; urls: string[]; fileIds: string[]; read: boolean; includeInternal?: boolean };

const isRequest = (v: Record<string, unknown>): v is Record<string, unknown> & Request =>
  typeof v.messageId === "string" && typeof v.instruction === "string" && typeof v.text === "string"
  && Array.isArray(v.urls) && Array.isArray(v.fileIds) && typeof v.read === "boolean";

/** Logs the start of a run, which read_page counts, through `exec`: the creating transaction or the database. */
const started = (exec: Pick<typeof db, "insert">, m: Membership, deck: Deck, r: Request, attempt: number) =>
  exec.insert(generations).values({
    orgId: m.org.id, deckId: deck.id, userId: m.user.id, kind: logKind(deck.kind), status: "ok", durationMs: 0,
    input: { stage: GENERATION_START, attempt, ...r },
  });

/** The caller's uploads with these ids. One that is not there, or not theirs, is refused by its id. */
async function uploadsOf(m: Caller, fileIds: string[]) {
  const rows = fileIds.length
    ? await db.select({ id: knowledgeFiles.id, orgId: knowledgeFiles.orgId, uploadedBy: knowledgeFiles.uploadedBy, purpose: knowledgeFiles.purpose, status: knowledgeFiles.status, name: knowledgeFiles.name, sheets: knowledgeFiles.sheets })
      .from(knowledgeFiles).where(inArray(knowledgeFiles.id, fileIds))
    : [];
  const notYours = filesNotYours(fileIds, rows, { orgId: m.org.id, userId: m.user.id });
  if (notYours.length) throw new ConnectorError(`No uploaded file with id ${notYours.join(", ")} among your uploads. Upload the file first and pass the file_id the upload returns.`);
  return rows;
}

/**
 * Starts a page that Allpage's model writes from the caller's material, and answers at once: the page exists, its
 * instruction is stored as the first message of its conversation, the page's lock is taken, and the writing goes on
 * after the answer.
 */
export async function startGeneration(m: Caller, input: GenerateInput, later: Later) {
  if (input.user_agreed !== true) throw new ConnectorError(NOT_AGREED);
  const instruction = input.instruction.trim();
  if (!instruction) throw new ConnectorError('Say what the page should be, in "instruction".');
  const title = input.title?.trim().slice(0, 120);
  if (input.title !== undefined && !title) throw new ConnectorError('"title" is empty. Leave it out to have the page named after what Allpage writes.');
  const kind = input.kind ?? "slides";
  if (kind === "page" && (input.mode !== undefined || input.theme !== undefined)) throw new ConnectorError(`A Free page designs its own look: it takes no ${input.mode !== undefined ? '"mode"' : '"theme"'}. Those belong to slides (kind "slides").`);
  const text = input.text?.trim() ?? "";
  const urls = [...new Set((input.urls ?? []).map((u) => u.trim()))];
  const fileIds = [...new Set(input.file_ids ?? [])];
  const includeInternal = input.include_internal_columns === true;
  if (urls.length + fileIds.length > MAX_SOURCES) throw new ConnectorError(`One page takes at most ${MAX_SOURCES} files and URLs together; this call has ${urls.length + fileIds.length}.`);
  const notUrl = urls.find((u) => !/^https?:\/\//i.test(u) || !URL.canParse(u));
  if (notUrl !== undefined) throw new ConnectorError(`"${notUrl}" is not an http(s) URL.`);
  if (input.theme !== undefined && !isThemeSlug(input.theme)) throw new ConnectorError(`Unknown theme "${input.theme}". The themes are listed in this server's instructions.`);
  if (!aiConfigured()) throw new ConnectorError(`${sentence("en", SITE_PROBLEM)} Allpage cannot write pages itself until then. Write the page yourself with create_page.`);

  if (await whyNotStart(m.user.id, false)) throw new ConnectorError(`Nothing was written: the user's Allpage balance is too low for Allpage's AI. Tell them they can add money at ${balanceUrl()}, or write the page yourself with create_page, which is free.`);

  const rows = await uploadsOf(m, fileIds);

  const { deck, request, lockToken } = await withTransaction(async (tx) => {
    if (!(await isUserActiveForShare(tx, m.user.id))) throw new ConnectorError("This account has been suspended.");
    const lockToken = nextLockUntil();
    // taken as the page is created, so no read_page, on any server, finds it unanswered and unheld
    const deck = await addDeck(tx, {
      orgId: m.org.id, ownerId: m.user.id, kind, departmentId: null, period: null, title: title || provisionalTitle(instruction),
      lang: pageLang(instruction), theme: input.theme ?? parseTheme(m.org.settings.defaultTheme ?? ""), markdown: "",
      lockedBy: m.user.id, lockedUntil: lockToken,
    }, { auto: !title }).catch(refusal);
    await countUse(tx, m.user.id, "generation").catch(refusal);
    // each link locks its file, so they go in the order dropUnused locks them in
    if (fileIds.length) await tx.insert(deckSources).values([...fileIds].sort().map((fileId) => ({ deckId: deck.id, fileId })));
    if (includeInternal) for (const fileId of fileIds) await chooseInternal(deck.id, fileId, true, tx);
    const [message] = await tx.insert(deckMessages).values({ deckId: deck.id, userId: m.user.id, role: "user", content: instruction, attachments: fileIds, slideIndex: null }).returning();
    const request: Request = { messageId: message.id, instruction, text, urls, fileIds, read: input.mode !== "present", includeInternal };
    await started(tx, m, deck, request, 1);
    return { deck, request, lockToken };
  }).catch(async (e) => {
    // a file was deleted since they were looked up: looking again says which
    if (pointsNowhere(e, "deck_sources_file_id_knowledge_files_id_fk")) await uploadsOf(m, fileIds);
    throw e;
  });

  const leftOut = includeInternal ? [] : rows.flatMap((f) => {
    const columns = internalNames(f.sheets);
    return columns.length ? [{ file_id: f.id, name: f.name, columns }] : [];
  });
  const startedAt = Date.now();
  later(() => writeAndAlert(m, deck, request, startedAt, lockToken));
  return { id: deck.id, kind: deck.kind, status: "generating" as const, studio_url: studioUrl(deck), ...(leftOut.length ? { left_out: leftOut, left_out_note: INTERNAL_NOTE } : {}), next: POLL };
}

/**
 * Starts an interrupted generation's second run, from the request its first run logged. Taking the page's lock is
 * the claim: of two read_page calls that find it interrupted, one restarts it and the other finds it being written.
 */
export async function resumeGeneration(m: Membership, deck: Deck, later: Later): Promise<boolean> {
  const startRows = () => db.select({ input: generations.input, createdAt: generations.createdAt }).from(generations)
    .where(and(eq(generations.deckId, deck.id), sql`${generations.input}->>'stage' = ${GENERATION_START}`)).orderBy(desc(generations.createdAt));
  const [latest] = await startRows();
  if (!latest || !isRequest(latest.input) || !resumable({ startedAt: latest.createdAt, now: new Date(), saved: saved(deck) })) return false;
  const lockToken = await takeLock(deck.id, m.user.id, { renew: false });
  if (!lockToken) return !(await isUserSuspended(m.user.id));
  // read again under the lock: another resume, a studio save or an update_page may have come in between
  const [[fresh], runs] = await Promise.all([db.select().from(decks).where(eq(decks.id, deck.id)).limit(1), startRows()]);
  if (!fresh || saved(fresh) || runs.length >= MAX_ATTEMPTS) {
    await releaseLock(deck.id, m.user.id, lockToken);
    return false;
  }
  const { messageId, instruction, text, urls, fileIds, read, includeInternal } = latest.input;
  const request = { messageId, instruction, text, urls, fileIds, read, includeInternal: includeInternal === true };
  await started(db, m, deck, request, 2);
  later(() => writeAndAlert(m, fresh, request, Date.now(), lockToken));
  return true;
}

/** Whether anything was saved to the page; a generated page starts empty, and a resumed run must not write over it. */
const saved = (deck: Pick<Deck, "kind" | "currentVersionId" | "markdown">) => (deck.kind === "page" ? deck.currentVersionId !== null : deck.markdown.trim() !== "");

/** The name the text of a call is kept under, by whether the page is Chinese. */
const TEXT_NAME = { zh: "随请求提供的文字.txt", other: "Text given with the request.txt" };

/**
 * Takes a file that is being removed from the page out of what its runs logged since the file came: the request, or a resumed
 * run would keep the text or the address again, and the model's own words in a failure, which read_page repeats.
 */
export async function forgetMaterial(tx: Tx, deckId: string, file: { id: string; name: string; url: string | null }, since: SQL): Promise<void> {
  const ofDeck = eq(generations.deckId, deckId);
  for (const { id, input } of await tx.select({ id: generations.id, input: generations.input }).from(generations).where(and(ofDeck, sql`${generations.input}->>'stage' = ${GENERATION_START}`))) {
    if (!isRequest(input)) continue;
    const isText = !file.url && Object.values(TEXT_NAME).includes(file.name) && !input.fileIds.includes(file.id);
    await tx.update(generations).set({ input: { ...input, text: isText ? "" : input.text, urls: input.urls.filter((u) => u !== file.url), fileIds: input.fileIds.filter((f) => f !== file.id) } }).where(eq(generations.id, id));
  }
  for (const { id, error } of await tx.select({ id: generations.id, error: generations.error }).from(generations).where(and(ofDeck, eq(generations.status, "failed"), gte(generations.createdAt, since)))) {
    if (error?.code === "ai.asked") await tx.update(generations).set({ error: msg("ai.noSlides") }).where(eq(generations.id, id));
  }
}

/**
 * The material not kept yet, as sources of the page: the text, and each URL. A resumed run keeps only what its
 * interrupted run did not get to.
 */
async function gather(m: Membership, deck: Deck, r: Request) {
  const who = { orgId: m.org.id, userId: m.user.id };
  const kept = await db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name, url: knowledgeFiles.sourceUrl }).from(deckSources)
    .innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId)).where(eq(deckSources.deckId, deck.id));
  const textName = deck.lang === "zh-CN" ? TEXT_NAME.zh : TEXT_NAME.other;
  await reading(async () => {
    const keep = async (fileId: string) => {
      await db.insert(deckSources).values({ deckId: deck.id, fileId });
      if (r.includeInternal) await chooseInternal(deck.id, fileId, true);
    };
    if (r.text && !kept.some((f) => f.name === textName && !f.url && !r.fileIds.includes(f.id))) {
      const data = new TextEncoder().encode(r.text);
      await keep((await keepFile(m, { name: textName, mime: "text/plain", data }, await readUpload(data, textName, who))).id);
    }
    for (const url of r.urls) if (!kept.some((f) => f.url === url)) await keep(await keepUrl(m, url));
  });
}

async function writeAndAlert(m: Membership, deck: Deck, r: Request, startedAt: number, lockToken: Date) {
  await write(m, deck, r, startedAt, lockToken);
  await alertAccount(m.user.id);
}

/**
 * Gathers the material and runs the page's first turn, then lets go of the page. Whatever goes wrong is logged
 * against the page, which is where read_page finds the reason.
 */
async function write(m: Membership, deck: Deck, r: Request, startedAt: number, lockToken: Date) {
  const who = { orgId: m.org.id, userId: m.user.id };
  const release = markRunning(deck.id);
  const watch = watchTurnStop({ deckId: deck.id, userId: m.user.id, token: lockToken });
  // a page turn releases the lock itself; releasing it again after that could drop a studio turn that took it since
  let lockHandedOver = false;
  try {
    if (watch.signal.aborted) return;
    await gather(m, deck, r);
    if (watch.signal.aborted) return;
    const sources = await loadSources(deck.id);
    // the message lists what was read and sent with it, as a studio message does
    const failed = new Set((await db.select({ id: knowledgeFiles.id }).from(deckSources).innerJoin(knowledgeFiles, eq(knowledgeFiles.id, deckSources.fileId))
      .where(and(eq(deckSources.deckId, deck.id), eq(knowledgeFiles.status, "failed")))).map((f) => f.id));
    await db.update(deckMessages).set({ attachments: sources.map((s) => s.id).filter((id) => !failed.has(id)) }).where(eq(deckMessages.id, r.messageId));
    const gave = r.fileIds.length + r.urls.length + (r.text ? 1 : 0) > 0;
    if (gave && !sources.some((s) => s.pages.length || s.sheets?.length)) throw new UserError(msg("turn.material"));
    const [user] = await db.select({ lang: users.lang }).from(users).where(eq(users.id, m.user.id)).limit(1);
    const uiLang = parseLang(user?.lang);
    if (watch.signal.aborted) return;
    if (deck.kind === "page") {
      lockHandedOver = true;
      const given = sources.filter((s) => !failed.has(s.id));
      const turn = await runPageTurn({
        deck, userId: m.user.id, message: r.instruction, turnId: r.messageId, replyContext: { earlier: [], uiLang }, author: authorOf(m.org), signal: watch.signal, onEvent: () => {}, lockHeld: true, lockToken,
        // the request's time limit counts from its start, and gathering the material spent part of it
        budgetMs: timeLeft(TURN_BUDGET_MS, startedAt),
        read: readOf(given),
        attachments: pageAttachments(given),
      });
      if (turn.status === "failed") throw new UserError(turn.message);
    } else {
      const turn = await runTurn({
        deck, org: m.org, userId: m.user.id, message: r.instruction, turnId: r.messageId, slideIndex: null, uiLang, slides: [], page: r.read,
        stored: [], data: { values: {}, charts: {} }, sources, mayAsk: false, lockToken, signal: AbortSignal.any([watch.signal, deadline(TURN_BUDGET_MS, startedAt)]),
      });
      // it keeps the reason of any other failure itself
      if (turn.status === "aborted" && !watch.signal.aborted) throw new UserError(msg("timeout"));
    }
  } catch (e) {
    const error = describeFailure(e, msg("turn.internal"), { stage: "connector", deck: deck.id });
    await logRun({ ...who, deckId: deck.id, kind: logKind(deck.kind), input: { slide: null, instruction: r.instruction, stage: "connector" }, durationMs: 0, status: "failed", error });
  } finally {
    watch.dispose();
    release();
    if (!lockHandedOver) await releaseLock(deck.id, m.user.id, lockToken).catch((e) => logFailure("release page lock", e, { deck: deck.id }));
  }
}
