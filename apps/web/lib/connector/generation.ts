// Having WebDeck's own model write a page for a connector caller: the files it uploads beforehand, and the
// generation that goes on after the call has been answered.
import { eq, inArray } from "drizzle-orm";
import { isThemeSlug, parseTheme } from "@webdeck/deck";
import { db, withTransaction } from "@/lib/db";
import { deckMessages, deckSources, decks, knowledgeFiles } from "@/lib/db/schema";
import type { Membership } from "@/lib/tenant";
import { aiAvailable, logRun } from "@/lib/ai/client";
import { readUpload } from "@/lib/ai/vision";
import { MAX_FILE_BYTES } from "@/lib/extract/text";
import { fetchUrl } from "@/lib/extract/url";
import { pageLang, provisionalTitle } from "@/lib/first-turn";
import { runTurn } from "@/lib/slides/run-turn";
import { markRunning } from "@/lib/slides/running";
import { loadSources } from "@/lib/slides/store";
import { putObject } from "@/lib/storage";
import { newKey } from "@/lib/upload-ticket";
import { ConnectorError } from "./content";
import { studioUrl } from "./pages";
import { filesNotYours, GENERATIONS_PER_HOUR, MAX_SOURCES, oneAtATime, rateLimit, retryWhen } from "./limits";

/** The member a token speaks for, and which token it is. */
export type Caller = Membership & { tokenId: string };
/** Schedules work for after the call has been answered. The route passes Next's `after`. */
export type Later = (work: () => Promise<void>) => void;

const perHour = rateLimit(GENERATIONS_PER_HOUR, 60 * 60_000);
/** Reading a file or a URL holds it in memory, so the connector reads one at a time across all callers. */
export const reading = oneAtATime();

/** How often a caller should ask whether the page is written. */
export const POLL = "Generating takes from half a minute to a few minutes. Call read_page with this id every 15 seconds until its status is \"ready\" or \"failed\"; do not poll faster, and stop after 10 minutes.";

/** An upload that was not kept, with the HTTP status that says why. */
export class UploadRefused extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type Read = Awaited<ReturnType<typeof readUpload>>;

type Bytes = { name: string; mime: string | null; data: Uint8Array };

/** Records a read file as a source; `key` is where it is already stored, else it is stored now. */
async function keepFile(m: Membership, f: Bytes & { sourceUrl?: string; key?: string }, read: Read) {
  const key = f.key ?? newKey(m.org.id, f.name);
  if (!f.key) await putObject(key, f.data, f.mime ?? undefined);
  const [row] = await db.insert(knowledgeFiles).values({
    orgId: m.org.id, name: f.name, kind: read.kind, mime: f.mime, size: f.data.byteLength, storageKey: key, sourceUrl: f.sourceUrl ?? null,
    pages: read.pages, pageCount: read.pages.length, sheets: read.sheets, purpose: "report", status: "uploaded", uploadedBy: m.user.id, // kind-audit:ok
  }).returning();
  return row;
}

/**
 * Reads an uploaded file the way the site does and keeps it for a later generate_page. A file that cannot be
 * read is not kept, and the reason is the refusal.
 */
export async function keepUpload(m: Membership, f: Bytes & { key?: string }) {
  const data = f.data;
  if (data.byteLength === 0) throw new UploadRefused(400, "The file is empty.");
  if (data.byteLength > MAX_FILE_BYTES) throw new UploadRefused(413, "The file is over 50 MB.");
  let read: Read;
  try {
    read = await readUpload(data, f.name, { orgId: m.org.id, userId: m.user.id });
  } catch (e) {
    throw new UploadRefused(422, `WebDeck could not read this file: ${(e as Error).message}`);
  }
  const row = await keepFile(m, f, read);
  return { file_id: row.id, name: row.name, kind: row.kind, pages: row.pageCount };
}

/** What a URL points at, kept as a source. A URL that cannot be fetched or read is kept as a failed source with the reason, as a failed upload is in the studio. */
async function keepUrl(m: Membership, url: string): Promise<{ id: string; failed: string | null }> {
  try {
    const got = await fetchUrl(url);
    if (got.is === "file") return { id: (await keepFile(m, { ...got, sourceUrl: url }, await readUpload(got.data, got.name, { orgId: m.org.id, userId: m.user.id }))).id, failed: null };
    if (!got.pages.length) throw new Error("网页里没有读到文字");
    const [row] = await db.insert(knowledgeFiles).values({
      orgId: m.org.id, name: got.title.slice(0, 120) || url, kind: "url", sourceUrl: url, size: got.pages.reduce((n, p) => n + p.text.length, 0),
      pages: got.pages, pageCount: got.pages.length, purpose: "report", uploadedBy: m.user.id, // kind-audit:ok
    }).returning();
    return { id: row.id, failed: null };
  } catch (e) {
    const error = `读取失败：${(e as Error).message}`;
    const [row] = await db.insert(knowledgeFiles).values({
      orgId: m.org.id, name: url.slice(0, 120), kind: "url", sourceUrl: url, purpose: "report", status: "failed", error, uploadedBy: m.user.id, // kind-audit:ok
    }).returning();
    return { id: row.id, failed: `${url}: ${error}` };
  }
}

export type GenerateInput = { instruction: string; text?: string; urls?: string[]; file_ids?: string[]; mode?: "web" | "present"; theme?: string };

/**
 * Starts a page that WebDeck's model writes from the caller's material, and answers at once: the page exists, its
 * instruction is stored as the first message of its conversation, and the writing goes on after the answer.
 */
export async function startGeneration(m: Caller, input: GenerateInput, later: Later) {
  const instruction = input.instruction.trim();
  if (!instruction) throw new ConnectorError('Say what the page should be, in "instruction".');
  const text = input.text?.trim() ?? "";
  const urls = [...new Set((input.urls ?? []).map((u) => u.trim()))];
  const fileIds = [...new Set(input.file_ids ?? [])];
  if (urls.length + fileIds.length > MAX_SOURCES) throw new ConnectorError(`One page takes at most ${MAX_SOURCES} files and URLs together; this call has ${urls.length + fileIds.length}.`);
  const notUrl = urls.find((u) => !/^https?:\/\//i.test(u) || !URL.canParse(u));
  if (notUrl !== undefined) throw new ConnectorError(`"${notUrl}" is not an http(s) URL.`);
  if (input.theme !== undefined && !isThemeSlug(input.theme)) throw new ConnectorError(`Unknown theme "${input.theme}". The themes are listed in this server's instructions.`);
  if (!aiAvailable()) throw new ConnectorError("This WebDeck has no AI key configured, so it cannot write pages itself. Write the page yourself with create_page.");

  const rows = fileIds.length
    ? await db.select({ id: knowledgeFiles.id, orgId: knowledgeFiles.orgId, uploadedBy: knowledgeFiles.uploadedBy, purpose: knowledgeFiles.purpose, status: knowledgeFiles.status })
      .from(knowledgeFiles).where(inArray(knowledgeFiles.id, fileIds))
    : [];
  const notYours = filesNotYours(fileIds, rows, { orgId: m.org.id, userId: m.user.id });
  if (notYours.length) throw new ConnectorError(`No uploaded file with id ${notYours.join(", ")} among your uploads. Upload the file first and pass the file_id the upload returns.`);

  const allowance = perHour(m.tokenId);
  if (!allowance.ok) throw new ConnectorError(`A token may start at most ${GENERATIONS_PER_HOUR} generations an hour. Try again ${retryWhen(allowance.retryAt)}. Until then you can still write a page yourself with create_page.`);

  const { deck, message } = await withTransaction(async (tx) => {
    const [deck] = await tx.insert(decks).values({
      orgId: m.org.id, ownerId: m.user.id, kind: "slides", departmentId: null, period: null, title: provisionalTitle(instruction),
      lang: pageLang(instruction), theme: input.theme ?? parseTheme(m.org.settings.defaultTheme ?? ""), markdown: "",
    }).returning();
    if (fileIds.length) await tx.insert(deckSources).values(fileIds.map((fileId) => ({ deckId: deck.id, fileId })));
    const [message] = await tx.insert(deckMessages).values({ deckId: deck.id, userId: m.user.id, role: "user", content: instruction, attachments: fileIds, slideIndex: null }).returning();
    return { deck, message };
  });

  const release = markRunning(deck.id);
  later(() => write(m, deck, { messageId: message.id, instruction, text, urls, fileIds, page: input.mode !== "present" }).finally(release));
  return { id: deck.id, status: "generating" as const, studio_url: studioUrl(deck.id), next: POLL };
}

/** Gathers the material and runs the page's first turn. Whatever goes wrong is logged against the page, which is where read_page finds the reason. */
async function write(m: Membership, deck: typeof decks.$inferSelect, o: { messageId: string; instruction: string; text: string; urls: string[]; fileIds: string[]; page: boolean }) {
  const who = { orgId: m.org.id, userId: m.user.id };
  try {
    const added: { id: string; failed: string | null }[] = [];
    await reading(async () => {
      if (o.text) {
        const name = deck.lang === "zh-CN" ? "随请求提供的文字.txt" : "Text given with the request.txt";
        const data = new TextEncoder().encode(o.text);
        added.push({ id: (await keepFile(m, { name, mime: "text/plain", data }, await readUpload(data, name, who))).id, failed: null });
      }
      for (const url of o.urls) added.push(await keepUrl(m, url));
    });
    if (added.length) {
      await db.insert(deckSources).values(added.map((f) => ({ deckId: deck.id, fileId: f.id })));
      // the message lists what was read and sent with it, as a studio message does
      await db.update(deckMessages).set({ attachments: [...o.fileIds, ...added.filter((f) => !f.failed).map((f) => f.id)] }).where(eq(deckMessages.id, o.messageId));
    }
    const sources = await loadSources(deck.id);
    const gave = o.fileIds.length + added.length > 0;
    if (gave && !sources.some((s) => s.pages.length || s.sheets?.length)) throw new Error(`None of the material could be read. ${added.flatMap((f) => f.failed ?? []).join("; ")}`);
    await runTurn({
      deck, org: m.org, userId: m.user.id, message: o.instruction, slideIndex: null, slides: [], page: o.page,
      stored: [], data: { values: {}, charts: {} }, sources,
    });
  } catch (e) {
    console.error("[webdeck] connector generation", deck.id, e);
    await logRun({ ...who, deckId: deck.id, kind: "report", input: { slide: null, instruction: o.instruction, stage: "connector" }, durationMs: 0, status: "failed", error: (e as Error).message }); // kind-audit:ok
  }
}
