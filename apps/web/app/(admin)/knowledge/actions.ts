"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { glossary, knowledgeFiles, productCards, type CardField, type CardSource, type PageText } from "@/lib/db/schema";
import { requireSpace, requireSpaceAdmin } from "@/lib/tenant";
import { describeFailure, describeReadError } from "@/lib/errors";
import { deleteObject } from "@/lib/storage";
import { kindFromName } from "@/lib/extract/text";
import { takeUpload } from "@/lib/uploads";
import { fetchUrlPages } from "@/lib/extract/url";
import { readUpload } from "@/lib/ai/vision";
import { extractCardsForFile } from "@/lib/ai/extract";
import { internalFields, isInternalName } from "@/lib/knowledge/internal";
import { errorQuery, msg, type Message } from "@/lib/i18n/errors";

/** Reads and extracts files the browser already sent to storage (keys from /api/uploads). The form itself lists files it could not send. */
export async function addUploads(space: string, keys: string[]) {
  const m = await requireSpace(space);
  const ids: string[] = [];
  let missing = false;
  for (const key of keys) {
    const f = await takeUpload(m.org.id, key);
    if (!f) { missing = true; continue; }
    let kind = kindFromName(f.name, f.mime ?? "");
    let pages: PageText[] = [];
    let status: "uploaded" | "failed" = "uploaded"; let err: Message | null = null;
    try { ({ kind, pages } = await readUpload(f.data, f.name, { orgId: m.org.id, userId: m.user.id })); } catch (e) { status = "failed"; err = describeReadError(e, { stage: "read upload" }); }
    const [row] = await db.insert(knowledgeFiles).values({ orgId: m.org.id, name: f.name, kind, mime: f.mime, size: f.data.byteLength, storageKey: key, pages, pageCount: pages.length, status, error: err, uploadedBy: m.user.id }).returning();
    if (status === "uploaded") ids.push(row.id);
  }
  if (ids.length) after(async () => { for (const id of ids) await extractCardsForFile(id); });
  revalidatePath("/knowledge");
  redirect(`/knowledge${missing ? `?${errorQuery(msg("upload.someMissing"))}` : ids.length ? "?queued=" + ids.length : ""}`);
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
  const id = row!.id;
  after(() => extractCardsForFile(id));
  revalidatePath("/knowledge");
  redirect("/knowledge?queued=1");
}

export async function reextract(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("fileId"));
  // source files of slides belong to their slides, never to the knowledge base
  const [f] = await db.select({ id: knowledgeFiles.id }).from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge"))).limit(1);
  if (!f) return;
  await db.update(knowledgeFiles).set({ status: "extracting", error: null }).where(eq(knowledgeFiles.id, id));
  after(() => extractCardsForFile(id));
  revalidatePath("/knowledge");
  redirect("/knowledge?queued=1");
}

/** Extracts a file again with one of the internal columns that were left out, and with those added back before it. */
export async function addColumnBack(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("fileId")), column = String(formData.get("column"));
  const [f] = await db.select({ error: knowledgeFiles.error }).from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.orgId, m.org.id), eq(knowledgeFiles.purpose, "knowledge"))).limit(1);
  if (f?.error?.code !== "cards.skipped" || !f.error.params.columns.includes(column) || !isInternalName(column)) return;
  const cards = await db.select({ specs: productCards.specs }).from(productCards).where(eq(productCards.fileId, id));
  const columns = [...new Set([...cards.flatMap((c) => Object.keys(c.specs)).filter(isInternalName), column])];
  await db.update(knowledgeFiles).set({ status: "extracting", error: msg("cards.adding", { columns }) }).where(eq(knowledgeFiles.id, id));
  after(() => extractCardsForFile(id));
  revalidatePath("/knowledge");
  redirect("/knowledge?queued=1");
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

function field(formData: FormData, k: string, prev?: CardField | null): CardField | null {
  const v = String(formData.get(k) ?? "").trim();
  if (!v) return null;
  return { value: v, source: prev?.value === v ? prev.source : undefined };
}

export async function updateCard(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("cardId"));
  const [c] = await db.select().from(productCards).where(and(eq(productCards.id, id), eq(productCards.orgId, m.org.id))).limit(1);
  if (!c) return;
  const s = (k: string) => String(formData.get(k) ?? "").trim();
  const certs = s("certs").split(/[,，;/、]/).map((x) => x.trim()).filter(Boolean);
  // specs come as spec_key_N / spec_val_N pairs
  const specs: typeof c.specs = {};
  for (let i = 0; i < 20; i++) {
    const k = s(`spec_key_${i}`), v = s(`spec_val_${i}`);
    if (k && v) specs[k] = { value: v, source: c.specs[k]?.value === v ? c.specs[k]?.source : undefined };
  }
  await db.update(productCards).set({
    model: s("model") || c.model, name: s("name") || c.name, category: s("category") || null, description: s("description") || null, specs,
    priceRange: field(formData, "priceRange", c.priceRange), moq: field(formData, "moq", c.moq), leadTime: field(formData, "leadTime", c.leadTime), packing: field(formData, "packing", c.packing),
    certs: certs.length ? { value: certs, source: c.certs?.value.join() === certs.join() ? c.certs.source : undefined } : null,
    approved: formData.get("approved") === "on", approvedBy: formData.get("approved") === "on" ? m.user.id : null, approvedAt: formData.get("approved") === "on" ? new Date() : null,
    updatedAt: new Date(),
  }).where(eq(productCards.id, id));
  revalidatePath("/knowledge");
  redirect(`/knowledge?tab=cards&saved=${id}`);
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
    priceRange: f("priceRange"), moq: f("moq"), leadTime: f("leadTime"), packing: null, certs: s("certs") ? { value: s("certs").split(/[,，;/、]/).map((x) => x.trim()).filter(Boolean), source: manual } : null,
    sources: [manual], approved: true, approvedBy: m.user.id, approvedAt: new Date(),
  });
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=cards");
}

export async function addTerm(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const term = String(formData.get("term") ?? "").trim();
  if (!term) return;
  const translations: Record<string, string> = {};
  for (const [k, v] of formData.entries()) { const mm = k.match(/^t_(.+)$/); if (mm && String(v).trim()) translations[mm[1]] = String(v).trim(); }
  await db.insert(glossary).values({ orgId: m.org.id, term, translations, note: String(formData.get("note") ?? "").trim() || null }).onConflictDoUpdate({ target: [glossary.orgId, glossary.term], set: { translations, note: String(formData.get("note") ?? "").trim() || null } });
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=glossary");
}

export async function removeTerm(space: string, formData: FormData) {
  const m = await requireSpace(space);
  await db.delete(glossary).where(and(eq(glossary.id, String(formData.get("termId"))), eq(glossary.orgId, m.org.id)));
  revalidatePath("/knowledge");
  redirect("/knowledge?tab=glossary");
}
