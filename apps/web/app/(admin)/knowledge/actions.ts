"use server";
import { isDeepStrictEqual } from "node:util";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db, withTransaction } from "@/lib/db";
import { glossary, knowledgeFiles, productCards, type CardField, type CardSource, type PageText } from "@/lib/db/schema";
import { requireSpace, requireSpaceAdmin } from "@/lib/tenant";
import { describeFailure, describeReadError, UserError } from "@/lib/errors";
import type { Edits, Fields, FormSaved } from "@/lib/form-edits";
import { cardFields, termFields } from "@/lib/form-fields";
import { saveForm, toWrite } from "@/lib/save-form";
import { SPEC_FIELD } from "@/lib/knowledge/cards";
import { cardPatch, splitCerts } from "@/lib/knowledge/card-form";
import { deleteObject } from "@/lib/storage";
import { kindFromName } from "@/lib/extract/text";
import { takeUpload } from "@/lib/uploads";
import { fetchUrlPages } from "@/lib/extract/url";
import { readUpload } from "@/lib/ai/vision";
import { extractCardsForFile } from "@/lib/ai/extract";
import { internalFields, isInternalName } from "@/lib/knowledge/internal";
import { errorQuery, msg, type Message } from "@/lib/i18n/errors";

/**
 * Reads and extracts files the browser already sent to storage (keys from /api/uploads); `missing` are the keys with no
 * file. It must not redirect: the form waits for the answer, and Next.js rejects the call of an action that redirects.
 */
export async function addUploads(space: string, keys: string[]): Promise<{ missing: string[] }> {
  const m = await requireSpace(space);
  const ids: string[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    const f = await takeUpload(m.org.id, key);
    if (!f) { missing.push(key); continue; }
    let kind = kindFromName(f.name, f.mime ?? "");
    let pages: PageText[] = [];
    let status: "uploaded" | "failed" = "uploaded"; let err: Message | null = null;
    try { ({ kind, pages } = await readUpload(f.data, f.name, { orgId: m.org.id, userId: m.user.id })); } catch (e) { status = "failed"; err = describeReadError(e, { stage: "read upload" }); }
    const [row] = await db.insert(knowledgeFiles).values({ orgId: m.org.id, name: f.name, kind, mime: f.mime, size: f.data.byteLength, storageKey: key, pages, pageCount: pages.length, status, error: err, uploadedBy: m.user.id }).returning();
    if (status === "uploaded") ids.push(row.id);
  }
  if (ids.length) after(async () => { for (const id of ids) await extractCardsForFile(id); });
  revalidatePath("/knowledge");
  return { missing };
}

export async function importUrl(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const url = String(formData.get("url") ?? "").trim();
  if (!/^https?:\/\//.test(url)) redirect(`/knowledge?${errorQuery(msg("url.scheme"))}`);
  let row: { id: string } | null = null; // eslint-disable-line prefer-const
  try {
    const { title, pages } = await fetchUrlPages(url);
    [row] = await db.insert(knowledgeFiles).values({ orgId: m.org.id, name: title.slice(0, 120) || url, kind: "url", sourceUrl: url, size: pages.reduce((s, p) => s + p.text.length, 0), pages, pageCount: pages.length, uploadedBy: m.user.id }).returning();
  } catch (e) {
    redirect(`/knowledge?${errorQuery(msg("url.failed", { reason: describeFailure(e, msg("read.internal"), { stage: "import url" }) }))}`);
  }
  extractLater(row!.id);
}

/** Extracts the file once the page has come back, which shows it on its way. */
function extractLater(id: string): never {
  after(() => extractCardsForFile(id));
  revalidatePath("/knowledge");
  redirect("/knowledge");
}

export async function reextract(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("fileId"));
  // source files of slides belong to their slides, never to the knowledge base
  const [f] = await db.select({ id: knowledgeFiles.id }).from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge"))).limit(1);
  if (!f) return;
  await db.update(knowledgeFiles).set({ status: "extracting", error: null, updatedAt: new Date() }).where(eq(knowledgeFiles.id, id));
  extractLater(id);
}

/** Extracts a file again with one of the internal columns that were left out, and with those added back before it. */
export async function addColumnBack(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("fileId")), column = String(formData.get("column"));
  const [f] = await db.select({ error: knowledgeFiles.error }).from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge"))).limit(1);
  if (f?.error?.code !== "cards.skipped" || !f.error.params.columns.includes(column) || !isInternalName(column)) return;
  const cards = await db.select({ specs: productCards.specs }).from(productCards).where(eq(productCards.fileId, id));
  const columns = [...new Set([...cards.flatMap((c) => Object.keys(c.specs)).filter(isInternalName), column])];
  await db.update(knowledgeFiles).set({ status: "extracting", error: msg("cards.adding", { columns }), updatedAt: new Date() }).where(eq(knowledgeFiles.id, id));
  extractLater(id);
}

export async function deleteFile(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("fileId"));
  const [f] = await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge"))).limit(1);
  if (!f) return;
  await db.delete(productCards).where(eq(productCards.fileId, id));
  await db.delete(knowledgeFiles).where(eq(knowledgeFiles.id, id));
  if (f.storageKey) await deleteObject(f.storageKey);
  revalidatePath("/knowledge");
  redirect("/knowledge");
}

/** Saves the fields of a card that were changed in its form. */
export async function updateCard(space: string, cardId: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpace(space);
  if (edits === undefined) redirect(`/knowledge?tab=cards&${errorQuery(msg("form.outdated"))}`);
  const saved = await saveForm(async (tx) => {
    const [c] = await tx.select().from(productCards).where(and(eq(productCards.id, cardId), eq(productCards.orgId, m.org.id))).for("update");
    if (!c) throw new UserError(msg("card.missing"));
    const set = toWrite(edits, cardFields(c), (name) => name.startsWith(SPEC_FIELD));
    // updatedAt marks a card someone edited
    if (!Object.keys(set).length) return cardFields(c);
    const [now] = await tx.update(productCards).set({ ...cardPatch(c, set, m.user.id), updatedAt: new Date() }).where(eq(productCards.id, c.id)).returning();
    return cardFields(now);
  });
  if (saved.ok) revalidatePath("/knowledge");
  return saved;
}

export async function setApproved(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("cardId")); const on = formData.get("approved") === "1";
  await db.update(productCards).set({ approved: on, approvedBy: on ? m.user.id : null, approvedAt: on ? new Date() : null, updatedAt: new Date() }).where(and(eq(productCards.id, id), eq(productCards.orgId, m.org.id)));
  revalidatePath("/knowledge");
}

/** Approves every card without internal details or, when they were confirmed on their own (`internal`), every card with them. */
export async function approveAll(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const fileId = String(formData.get("fileId") ?? "");
  const where = fileId ? and(eq(productCards.orgId, m.org.id), eq(productCards.fileId, fileId)) : eq(productCards.orgId, m.org.id);
  const internal = formData.get("internal") === "1";
  const ids = (await db.select().from(productCards).where(where)).filter((c) => internalFields(c).length > 0 === internal).map((c) => c.id);
  await db.update(productCards).set({ approved: true, approvedBy: m.user.id, approvedAt: new Date() }).where(and(where, inArray(productCards.id, ids)));
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=cards");
}

export async function deleteCard(space: string, formData: FormData) {
  const m = await requireSpace(space);
  await db.delete(productCards).where(and(eq(productCards.id, String(formData.get("cardId"))), eq(productCards.orgId, m.org.id)));
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=cards");
}

export async function createCard(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const s = (k: string) => String(formData.get(k) ?? "").trim();
  if (!s("model")) return;
  const manual: CardSource = { fileId: "", fileName: "手工录入" };
  const f = (k: string): CardField | null => (s(k) ? { value: s(k), source: manual } : null);
  await db.insert(productCards).values({
    orgId: m.org.id, model: s("model"), name: s("name") || s("model"), category: s("category") || null, description: s("description") || null, specs: {},
    priceRange: f("priceRange"), moq: f("moq"), leadTime: f("leadTime"), packing: null, certs: s("certs") ? { value: splitCerts(s("certs")), source: manual } : null,
    sources: [manual], approved: true, approvedBy: m.user.id, approvedAt: new Date(),
  });
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=cards");
}

/** `known`: what the glossary says about this term already; nothing was written. */
export type TermSaved = { ok: true } | { ok: false; error: Message; known?: Fields };

/**
 * Adds a term. When the glossary has it, its entry comes back first, and `seen` is that entry once the person decided to
 * put theirs over it: only the languages they filled in are replaced.
 */
export async function addTerm(space: string, input: string, filled: Fields, seen?: Fields): Promise<TermSaved> {
  const m = await requireSpace(space);
  if (filled === undefined) redirect(`/knowledge?tab=glossary&${errorQuery(msg("form.outdated"))}`);
  const term = String(input).trim();
  if (!term) return { ok: false, error: msg("content.invalid") };
  const mine = Object.fromEntries(Object.entries(filled).map(([name, v]) => [name, String(v).trim()]).filter(([name, v]) => v && (name === "note" || /^t_[\w-]+$/.test(name))));
  const entry = (fields: Fields) => ({
    translations: Object.fromEntries(Object.entries(fields).filter(([name]) => name !== "note").map(([name, v]) => [name.slice(2), v])), note: fields.note || null,
  });
  const known = await withTransaction(async (tx): Promise<Fields | null> => {
    const added = await tx.insert(glossary).values({ orgId: m.org.id, term, ...entry(mine) }).onConflictDoNothing().returning({ id: glossary.id });
    if (added.length) return null;
    const [g] = await tx.select().from(glossary).where(and(eq(glossary.orgId, m.org.id), eq(glossary.term, term))).for("update");
    if (!g) throw new Error("the term was removed meanwhile");
    const now = termFields(g);
    // an earlier try did arrive and only its answer was lost
    if (Object.entries(mine).every(([name, v]) => now[name] === v)) return seen || isDeepStrictEqual(now, { note: "", ...mine }) ? null : now;
    if (!seen || !isDeepStrictEqual({ ...seen }, now)) return now;
    await tx.update(glossary).set(entry({ ...now, ...mine })).where(eq(glossary.id, g.id));
    return null;
  });
  if (known) return { ok: false, error: msg("term.exists", { name: term }), known };
  revalidatePath("/knowledge");
  return { ok: true };
}

export async function removeTerm(space: string, formData: FormData) {
  const m = await requireSpace(space);
  await db.delete(glossary).where(and(eq(glossary.id, String(formData.get("termId"))), eq(glossary.orgId, m.org.id)));
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=glossary");
}
