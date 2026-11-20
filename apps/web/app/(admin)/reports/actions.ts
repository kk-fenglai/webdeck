"use server";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { isThemeSlug, parseTheme, type DeckData } from "@webdeck/deck";
import { db, withTransaction } from "@/lib/db";
import { deckValues, decks, departments } from "@/lib/db/schema";
import { requireMembership } from "@/lib/tenant";
import { requireLevel } from "@/lib/reports/permissions";
import { loadDeckData } from "@/lib/reports/store";
import { applyManualEdit } from "@/lib/reports/studio";
import { publishDeck } from "@/lib/publish";
import { shareUrl } from "@/lib/urls";
import type { Action } from "@/lib/reports/permissions-core";

/** Cookie holding the department last used for a new report (the default on /reports/new). */
const LAST_DEPARTMENT = "report_dept";

/** The report in the caller's org, after checking the caller may perform `action` on it. */
async function report(id: string, action: Action) {
  const m = await requireMembership();
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind !== "report") notFound();
  await requireLevel(m.user.id, m.org.id, deck, action);
  return { m, deck };
}

export async function createReport(formData: FormData) {
  const m = await requireMembership();
  const departmentId = String(formData.get("departmentId") ?? "");
  const period = String(formData.get("period") ?? "").trim().slice(0, 32);
  const [dept] = await db.select().from(departments)
    .where(and(eq(departments.id, departmentId), eq(departments.orgId, m.org.id), isNull(departments.archivedAt))).limit(1);
  if (!dept || !period) redirect("/reports/new?error=" + encodeURIComponent("请选择部门并填写时间段"));
  const title = String(formData.get("title") ?? "").trim().slice(0, 120) || `${dept.name} ${period} 汇报`;
  const [deck] = await db.insert(decks).values({
    orgId: m.org.id, ownerId: m.user.id, kind: "report", departmentId: dept.id, period, title,
    lang: "zh-CN", theme: parseTheme(m.org.settings.defaultTheme), markdown: "",
  }).returning();
  (await cookies()).set(LAST_DEPARTMENT, dept.id, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true });
  revalidatePath("/reports");
  redirect(`/reports/${deck.id}`);
}

/**
 * A manual edit from the data panel. Saved at once to deck_values (no version; versions are made at the end
 * of each chat turn and on publish). Runs under a row lock so it cannot interleave with saving an AI turn.
 */
export async function updateValue(deckId: string, key: string, value: number | string): Promise<DeckData> {
  const { m } = await report(deckId, "edit");
  if (typeof value === "string" ? !value.trim() || value.length > 200 : !Number.isFinite(value)) throw new Error("数字无效");
  await withTransaction(async (tx) => {
    await tx.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId)).for("update");
    const rows = await tx.select({ key: deckValues.key, data: deckValues.data }).from(deckValues).where(eq(deckValues.deckId, deckId)).for("update");
    const before = Object.fromEntries(rows.map((r) => [r.key, r.data]));
    const after = applyManualEdit(before, key, value, m.user.id, new Date().toISOString());
    for (const [k, v] of Object.entries(after)) {
      if (JSON.stringify(v) === JSON.stringify(before[k])) continue;
      await tx.update(deckValues).set({ data: v }).where(and(eq(deckValues.deckId, deckId), eq(deckValues.key, k)));
    }
    await tx.update(decks).set({ updatedAt: new Date() }).where(eq(decks.id, deckId));
  });
  return loadDeckData(deckId);
}

/** Theme switch from the studio's theme tag. Takes effect in the preview at once and in the next version. */
export async function setReportTheme(deckId: string, theme: string): Promise<void> {
  await report(deckId, "edit");
  if (!isThemeSlug(theme)) throw new Error("主题不存在");
  await db.update(decks).set({ theme, updatedAt: new Date() }).where(eq(decks.id, deckId));
  revalidatePath(`/reports/${deckId}`);
}

/** Marks the report as submitted (only submitted reports are read by later boss Q&A). */
export async function submitReport(deckId: string): Promise<void> {
  await report(deckId, "edit");
  await db.update(decks).set({ submittedAt: new Date(), updatedAt: new Date() }).where(eq(decks.id, deckId));
  revalidatePath(`/reports/${deckId}`);
  revalidatePath("/reports");
}

/** Publishes the current report (Markdown and numbers) to its short link; returns the link. */
export async function publishReport(deckId: string): Promise<{ url: string; version: number }> {
  const { m, deck } = await report(deckId, "shareExternal");
  if (!deck.markdown.trim()) throw new Error("还没有内容");
  const pub = await publishDeck(deck, m.org, m.user.id);
  revalidatePath(`/reports/${deckId}`);
  return { url: shareUrl(pub.slug), version: pub.version };
}
