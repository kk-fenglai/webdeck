"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckVersions } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { createVersion, publishDeck, revokePublication } from "@/lib/publish";
import { proposalTemplate } from "@/lib/templates";

async function ownDeck(id: string) {
  const m = await requireMembership();
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck) redirect("/decks");
  // reps edit their own decks; admins edit everything
  if (m.member.role !== "admin" && deck.ownerId !== m.user.id) redirect(`/decks/${id}?error=forbidden`);
  return { m, deck };
}

export async function createDeck(formData: FormData) {
  const m = await requireMembership();
  const title = String(formData.get("title") ?? "").trim();
  if (!title) return;
  const customerName = String(formData.get("customerName") ?? "").trim() || null;
  const customerCountry = String(formData.get("customerCountry") ?? "").trim() || null;
  const lang = String(formData.get("lang") ?? "en");
  const theme = String(formData.get("theme") ?? "vault");
  const markdown = proposalTemplate(lang, {
    title, company: m.org.brand.companyName || m.org.name, customer: customerName ?? "", country: customerCountry ?? "",
    rep: m.user.name || m.user.email, whatsapp: m.member.whatsapp || m.org.brand.whatsapp,
  });
  const [deck] = await db.insert(decks).values({ orgId: m.org.id, ownerId: m.user.id, title, customerName, customerCountry, lang, theme, markdown }).returning();
  await createVersion(deck, m.org, markdown, m.user.id, "模板");
  redirect(`/decks/${deck.id}`);
}

export async function saveMarkdown(id: string, markdown: string): Promise<{ ok: boolean; version?: number; error?: string }> {
  try {
    const { m, deck } = await ownDeck(id);
    const v = await createVersion(deck, m.org, markdown, m.user.id);
    revalidatePath(`/decks/${id}`);
    return { ok: true, version: v.version };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export async function updateDeckMeta(formData: FormData) {
  const id = String(formData.get("id"));
  const { m, deck } = await ownDeck(id);
  const title = String(formData.get("title") ?? "").trim() || deck.title;
  const patch = {
    title, customerName: String(formData.get("customerName") ?? "").trim() || null, customerCountry: String(formData.get("customerCountry") ?? "").trim() || null,
    lang: String(formData.get("lang") ?? deck.lang), theme: String(formData.get("theme") ?? deck.theme), updatedAt: new Date(),
  };
  await db.update(decks).set(patch).where(eq(decks.id, id));
  // metadata affects the rendered HTML → new version so the next publish picks it up
  await createVersion({ ...deck, ...patch }, m.org, deck.markdown, m.user.id, "更新信息");
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=settings`);
}

export async function publish(formData: FormData) {
  const id = String(formData.get("id"));
  const { m, deck } = await ownDeck(id);
  const password = String(formData.get("password") ?? "");
  const expires = String(formData.get("expiresAt") ?? "");
  await publishDeck(deck, m.org, m.user.id, {
    password: password || undefined,
    clearPassword: formData.get("clearPassword") === "on",
    expiresAt: expires ? new Date(expires + "T23:59:59") : null,
    requireEmail: formData.get("requireEmail") === "on",
  });
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=publish&published=1`);
}

export async function revoke(formData: FormData) {
  const id = String(formData.get("id"));
  await ownDeck(id);
  await revokePublication(id);
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=publish`);
}

export async function restoreVersion(formData: FormData) {
  const id = String(formData.get("id"));
  const versionId = String(formData.get("versionId"));
  const { m, deck } = await ownDeck(id);
  const [v] = await db.select().from(deckVersions).where(and(eq(deckVersions.id, versionId), eq(deckVersions.deckId, id))).limit(1);
  if (!v) redirect(`/decks/${id}?tab=versions`);
  await createVersion(deck, m.org, v.markdown, m.user.id, `回退到第 ${v.version} 版`);
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=versions&restored=${v.version}`);
}

export async function deleteDeck(formData: FormData) {
  const id = String(formData.get("id"));
  await ownDeck(id);
  await db.delete(decks).where(eq(decks.id, id));
  revalidatePath("/decks");
  redirect("/decks");
}
