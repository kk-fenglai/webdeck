"use server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckVersions } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { spaceKind } from "@/lib/kinds";
import { createVersion, publishDeck, revokePublication } from "@/lib/publish";
import { proposalTemplate } from "@/lib/templates";
import { parseTheme } from "@webdeck/deck";

async function ownDeck(id: string) {
  const m = await requireMembership();
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck) redirect("/home?type=proposal");
  if (spaceKind(deck.kind)) notFound(); // reports and pages have their own actions and permission levels
  // reps edit their own decks; admins edit everything
  if (m.member.role !== "admin" && deck.ownerId !== m.user.id) redirect(`/decks/${id}?error=forbidden`);
  return { m, deck };
}

type Membership = Awaited<ReturnType<typeof requireMembership>>;

async function insertProposal(m: Membership, v: { title: string; customerName: string | null; customerCountry: string | null; lang: string; theme: unknown }) {
  const theme = parseTheme(v.theme, m.org.settings.defaultTheme, "vault");
  const markdown = proposalTemplate(v.lang, {
    title: v.title, company: m.org.brand.companyName || m.org.name, customer: v.customerName ?? "", country: v.customerCountry ?? "",
    rep: m.user.name || m.user.email, whatsapp: m.member.whatsapp || m.org.brand.whatsapp,
  });
  const [deck] = await db.insert(decks).values({ orgId: m.org.id, ownerId: m.user.id, title: v.title, customerName: v.customerName, customerCountry: v.customerCountry, lang: v.lang, theme, markdown }).returning();
  await createVersion(deck, m.org, markdown, m.user.id, "模板");
  return deck;
}

export async function createDeck(formData: FormData) {
  const m = await requireMembership();
  const title = String(formData.get("title") ?? "").trim();
  if (!title) return;
  const deck = await insertProposal(m, {
    title,
    customerName: String(formData.get("customerName") ?? "").trim() || null,
    customerCountry: String(formData.get("customerCountry") ?? "").trim() || null,
    lang: String(formData.get("lang") ?? "en"),
    theme: formData.get("theme"),
  });
  redirect(`/decks/${deck.id}`);
}

/** Creates a named proposal from the starter template in the org's default language; a missing name comes back as a message, no redirect. */
export async function startProposal(input: { title: string }): Promise<{ id: string } | { error: string }> {
  const m = await requireMembership();
  const title = String(input.title ?? "").trim().slice(0, 120);
  if (!title) return { error: "请填写工程名称" };
  const deck = await insertProposal(m, { title, customerName: null, customerCountry: null, lang: m.org.settings.defaultLang ?? "en", theme: null });
  revalidatePath("/home");
  return { id: deck.id };
}

export async function saveMarkdown(id: string, markdown: string): Promise<{ ok: boolean; version?: number; error?: string }> {
  try {
    const { m, deck } = await ownDeck(id);
    const v = await createVersion(deck, m.org, markdown, m.user.id);
    revalidatePath(`/decks/${id}`);
    return { ok: true, version: v.version };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** One-click theme change from the style picker; keeps the comparison open so the rep can switch back. */
export async function setDeckTheme(formData: FormData) {
  const id = String(formData.get("id"));
  const { m, deck } = await ownDeck(id);
  const theme = parseTheme(formData.get("theme"), deck.theme);
  if (theme !== deck.theme) {
    await db.update(decks).set({ theme, updatedAt: new Date() }).where(eq(decks.id, id));
    await createVersion({ ...deck, theme }, m.org, deck.markdown, m.user.id, "更换主题");
  }
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?pick=${encodeURIComponent(String(formData.get("pick") ?? ""))}`);
}

export async function updateDeckMeta(formData: FormData) {
  const id = String(formData.get("id"));
  const { m, deck } = await ownDeck(id);
  const title = String(formData.get("title") ?? "").trim() || deck.title;
  const patch = {
    title, customerName: String(formData.get("customerName") ?? "").trim() || null, customerCountry: String(formData.get("customerCountry") ?? "").trim() || null,
    lang: String(formData.get("lang") ?? deck.lang), theme: parseTheme(formData.get("theme"), deck.theme), updatedAt: new Date(),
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
  revalidatePath("/home");
  redirect("/home?type=proposal");
}

// ---------- M3: AI generation, revision, translation ----------
import { deckTranslations, type GenerationBrief } from "@/lib/db/schema";
import { generateProposal, retrieveCards, reviseSlide, shortlistThemes, translateMarkdown } from "@/lib/ai/generate";
import { aiAvailable, describeAiError } from "@/lib/ai/client";
import { snapshotLanguages } from "@/lib/publish";
import { publications } from "@/lib/db/schema";

export async function generateDeck(formData: FormData) {
  const m = await requireMembership();
  const back = formData.get("from") === "home" ? "/home?error=" : "/decks/new?error=";
  if (!aiAvailable()) redirect(back + encodeURIComponent("未配置 AI 密钥，无法生成"));
  const s = (k: string) => String(formData.get(k) ?? "").trim();
  const brief: GenerationBrief = {
    brief: s("brief"), cardIds: formData.getAll("cardIds").map(String), lang: s("lang") || "en",
    incoterm: s("incoterm") || undefined, currency: s("currency") || undefined, customerName: s("customerName") || undefined, customerCountry: s("customerCountry") || undefined,
  };
  if (!brief.brief) redirect(back + encodeURIComponent("请用一句话说明要做什么方案"));
  const cards = await retrieveCards(m.org.id, brief.brief, brief.cardIds);
  let markdown: string, title: string, styleProblems: string[], picks: string[];
  try {
    const [r, shortlist] = await Promise.all([
      generateProposal({ org: m.org, userId: m.user.id, brief, cards, title: s("title") || undefined }),
      shortlistThemes({ orgId: m.org.id, userId: m.user.id, brief }),
    ]);
    markdown = r.markdown; title = s("title") || r.title; styleProblems = r.styleProblems; picks = shortlist;
  } catch (e) {
    redirect(back + encodeURIComponent("生成失败：" + describeAiError(e)));
  }
  const [deck] = await db.insert(decks).values({ orgId: m.org.id, ownerId: m.user.id, title, customerName: brief.customerName ?? null, customerCountry: brief.customerCountry ?? null, lang: brief.lang, theme: parseTheme(picks[0], m.org.settings.defaultTheme, "vault"), markdown }).returning();
  await createVersion(deck, m.org, markdown, m.user.id, "AI 生成");
  const q = new URLSearchParams({ generated: "1", pick: picks.join(",") });
  if (styleProblems.length) q.set("style", styleProblems.join(","));
  redirect(`/decks/${deck.id}?${q}`);
}

export async function reviseSlideAction(id: string, markdown: string, slideIndex: number, instruction: string): Promise<{ ok: boolean; markdown?: string; error?: string }> {
  try {
    const { m, deck } = await ownDeck(id);
    if (!aiAvailable()) return { ok: false, error: "未配置 AI 密钥" };
    const next = await reviseSlide({ orgId: m.org.id, deckId: id, userId: m.user.id, markdown, slideIndex, instruction, theme: deck.theme });
    return { ok: true, markdown: next };
  } catch (e) { return { ok: false, error: describeAiError(e) }; }
}

export async function translateDeckAction(formData: FormData) {
  const id = String(formData.get("id"));
  const lang = String(formData.get("lang") ?? "");
  const { m, deck } = await ownDeck(id);
  if (!lang || lang === deck.lang) redirect(`/decks/${id}?tab=languages`);
  if (!aiAvailable()) redirect(`/decks/${id}?tab=languages&error=${encodeURIComponent("未配置 AI 密钥")}`);
  try {
    const { markdown, provider } = await translateMarkdown({ orgId: m.org.id, deckId: id, userId: m.user.id, markdown: deck.markdown, from: deck.lang, to: lang });
    await db.insert(deckTranslations).values({ deckId: id, lang, markdown, sourceVersionId: deck.currentVersionId, stale: false, provider, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [deckTranslations.deckId, deckTranslations.lang], set: { markdown, sourceVersionId: deck.currentVersionId, stale: false, provider, updatedAt: new Date() } });
  } catch (e) {
    redirect(`/decks/${id}?tab=languages&error=${encodeURIComponent("翻译失败：" + describeAiError(e))}`);
  }
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=languages&done=${lang}`);
}

export async function translateAllStale(formData: FormData) {
  const id = String(formData.get("id"));
  const { m, deck } = await ownDeck(id);
  const stale = await db.select().from(deckTranslations).where(and(eq(deckTranslations.deckId, id), eq(deckTranslations.stale, true)));
  for (const t of stale) {
    try {
      const { markdown, provider } = await translateMarkdown({ orgId: m.org.id, deckId: id, userId: m.user.id, markdown: deck.markdown, from: deck.lang, to: t.lang });
      await db.update(deckTranslations).set({ markdown, sourceVersionId: deck.currentVersionId, stale: false, provider, updatedAt: new Date() }).where(eq(deckTranslations.id, t.id));
    } catch (e) {
      redirect(`/decks/${id}?tab=languages&error=${encodeURIComponent(`${t.lang} 翻译失败：` + describeAiError(e))}`);
    }
  }
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=languages&done=all`);
}

export async function removeTranslation(formData: FormData) {
  const id = String(formData.get("id"));
  const lang = String(formData.get("lang"));
  await ownDeck(id);
  await db.delete(deckTranslations).where(and(eq(deckTranslations.deckId, id), eq(deckTranslations.lang, lang)));
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=languages`);
}

/** Pushes the current translations to the live link without changing the primary version. */
export async function republishLanguages(formData: FormData) {
  const id = String(formData.get("id"));
  const { m, deck } = await ownDeck(id);
  const [pub] = await db.select().from(publications).where(eq(publications.deckId, id)).limit(1);
  if (pub && !pub.revokedAt) await snapshotLanguages(deck, m.org, pub.id, pub.version);
  revalidatePath(`/decks/${id}`);
  redirect(`/decks/${id}?tab=languages&done=published`);
}
