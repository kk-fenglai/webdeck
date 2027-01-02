"use server";
import { isDeepStrictEqual } from "node:util";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/lib/db";
import { glossary, knowledgeFiles, members, productCards, type CardField, type CardSource } from "@/lib/db/schema";
import { requireSpace, requireSpaceAdmin, type Membership } from "@/lib/tenant";
import { describeFailure, logFailure, UserError, writeRefused } from "@/lib/errors";
import type { Edits, Fields, FormSaved } from "@/lib/form-edits";
import { cardFields, termFields } from "@/lib/form-fields";
import { saveForm, toWrite } from "@/lib/save-form";
import { SPEC_FIELD } from "@/lib/knowledge/cards";
import { cardPatch, splitCerts } from "@/lib/knowledge/card-form";
import { mayDelete } from "@/lib/knowledge/may-delete";
import { deleteStored } from "@/lib/slides/delete";
import { fetchUrlPages } from "@/lib/extract/url";
import { extractCardsForFile, extractNewFile, takeFile, type Run } from "@/lib/ai/extract";
import { internalFields } from "@/lib/knowledge/internal";
import { errorQuery, msg, type Message } from "@/lib/i18n/errors";

export async function importUrl(space: string, formData: FormData) {
  const requestedAt = Date.now();
  const m = await requireSpace(space);
  const url = String(formData.get("url") ?? "").trim();
  if (!/^https?:\/\//.test(url)) redirect(`/knowledge?${errorQuery(msg("url.scheme"))}`);
  let fetched: Awaited<ReturnType<typeof fetchUrlPages>>;
  try {
    fetched = await fetchUrlPages(url);
  } catch (e) {
    redirect(`/knowledge?${errorQuery(msg("url.failed", { reason: describeFailure(e, msg("read.internal"), { stage: "import url" }) }))}`);
  }
  const { title, pages } = fetched;
  let row: { id: string };
  try {
    [row] = await db.insert(knowledgeFiles).values({ orgId: m.org.id, name: title.slice(0, 120) || url, kind: "url", sourceUrl: url, size: pages.reduce((s, p) => s + p.text.length, 0), pages, pageCount: pages.length, uploadedBy: m.user.id }).returning();
  } catch (e) {
    logFailure("failed", e, { stage: "import url" });
    redirect(`/knowledge?${errorQuery(writeRefused(e) ? msg("save.failed") : msg("step.unknown"))}`);
  }
  after(() => extractNewFile(m.org.id, row.id, requestedAt));
  revalidatePath("/knowledge");
  redirect("/knowledge");
}

export async function reextract(space: string, formData: FormData) {
  const m = await requireSpace(space);
  extractAgain(await takeFile(m.org.id, String(formData.get("fileId")), "again"));
}

/** Extracts a file again with one of the internal columns that were left out, and with those added back before it. */
export async function addColumnBack(space: string, formData: FormData) {
  const m = await requireSpace(space);
  extractAgain(await takeFile(m.org.id, String(formData.get("fileId")), { column: String(formData.get("column")) }));
}

/** Without a run someone else has the file, or it is gone, and the page shows which. */
function extractAgain(run: Run | null): never {
  if (run) after(() => extractCardsForFile(run));
  revalidatePath("/knowledge");
  redirect("/knowledge");
}

/** The membership as it is while the deletion runs: someone made a member or removed since the click has no more right to it. */
const memberNow = async (tx: Tx, m: Membership) => (await tx.select().from(members).where(eq(members.id, m.member.id)).for("share"))[0];

export async function deleteFile(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("fileId"));
  const { allowed, storageKey } = await withTransaction(async (tx) => {
    const member = await memberNow(tx, m);
    // an extraction that ends now waits here, and then finds no file to write cards for
    const [f] = await tx.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge"))).for("update");
    const allowed = !f || mayDelete(member, f);
    if (!f || !allowed) return { allowed };
    await tx.delete(productCards).where(eq(productCards.fileId, id));
    await tx.delete(knowledgeFiles).where(eq(knowledgeFiles.id, id));
    return { allowed, storageKey: f.storageKey };
  });
  if (storageKey) await deleteStored({ file: id }, [storageKey]);
  revalidatePath("/knowledge");
  redirect(allowed ? "/knowledge" : `/knowledge?${errorQuery(msg("forbidden"))}`);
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

/**
 * Approves the cards the page showed as pending: those without internal details or, when they were confirmed on their own
 * (`internal`), those with them. `cards` names them, so one that came since is not approved unseen.
 */
export async function approveAll(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const shown = formData.get("cards");
  if (shown === null) redirect(`/knowledge?tab=cards&${errorQuery(msg("form.outdated"))}`);
  const where = and(eq(productCards.orgId, m.org.id), eq(productCards.approved, false));
  const internal = formData.get("internal") === "1";
  const ids = (await db.select().from(productCards).where(and(where, inArray(productCards.id, String(shown).split(","))))).filter((c) => internalFields(c).length > 0 === internal).map((c) => c.id);
  await db.update(productCards).set({ approved: true, approvedBy: m.user.id, approvedAt: new Date() }).where(and(where, inArray(productCards.id, ids)));
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=cards");
}

export async function deleteCard(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const card = and(eq(productCards.id, String(formData.get("cardId"))), eq(productCards.orgId, m.org.id));
  const allowed = await withTransaction(async (tx) => {
    const member = await memberNow(tx, m);
    const [c] = await tx.select({ uploadedBy: knowledgeFiles.uploadedBy }).from(productCards).leftJoin(knowledgeFiles, eq(knowledgeFiles.id, productCards.fileId)).where(card);
    if (c && !mayDelete(member, c)) return false;
    await tx.delete(productCards).where(card);
    return true;
  });
  revalidatePath("/knowledge");
  redirect(`/knowledge?tab=cards${allowed ? "" : `&${errorQuery(msg("forbidden"))}`}`);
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
