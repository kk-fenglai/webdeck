"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, members, notifyChannels, orgs } from "@/lib/db/schema";
import { requireSpace, requireSpaceAdmin } from "@/lib/tenant";
import { token } from "@/lib/ids";
import { sendEmail } from "@/lib/email";
import { logMail } from "@/lib/errors";
import { postWebhook, testCode } from "@/lib/webhook";
import { appUrl } from "@/lib/urls";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import type { DocDefaults } from "@/lib/slides/types";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { brandFields, docDefaultFields } from "@/lib/form-fields";
import { isEdits, saveForm, toWrite } from "@/lib/save-form";
import { errorQuery, msg } from "@/lib/i18n/errors";

export async function updateBrand(space: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpaceAdmin(space);
  if (!isEdits(edits)) redirect(`/settings?${errorQuery(msg("form.outdated"))}`);
  const saved = await saveForm(async (tx) => {
    const [o] = await tx.select().from(orgs).where(eq(orgs.id, m.org.id)).for("update");
    const set = toWrite(edits, brandFields(o));
    const s = (k: string) => set[k]?.trim();
    const brand = { ...o.brand }, settings = { ...o.settings };
    for (const k of ["companyName", "website"] as const) if (k in set) brand[k] = s(k);
    for (const k of ["primary", "secondary"] as const) if (k in set) brand[k] = s(k) || DEFAULT_BRAND[k];
    if ("defaultLang" in set) settings.defaultLang = s("defaultLang") || "en";
    if ("repeatNotifyMinutes" in set) settings.repeatNotifyMinutes = Math.max(0, parseInt(s("repeatNotifyMinutes") || "60", 10) || 60);
    const name = s("name") || o.name;
    // filling in a company turns a personal space into that company's
    if (brand.companyName || name !== o.name) delete settings.personalOf;
    const [now] = await tx.update(orgs).set({ name, brand, settings }).where(eq(orgs.id, o.id)).returning();
    return brandFields(now);
  });
  if (saved.ok) revalidatePath("/settings");
  return saved;
}

export async function invite(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = formData.get("role") === "admin" ? "admin" : "rep";
  if (!email) return;
  const [inv] = await db.insert(invites).values({ orgId: m.org.id, email, role, token: token() }).returning();
  const link = appUrl(`/onboarding?invite=${inv.token}`);
  const failed = (saved: string) => (why: string) => {
    logMail("invite mail", why);
    return saved;
  };
  const saved = await sendEmail({
    to: email, subject: `${m.user.name || m.user.email} 邀请你加入 ${m.org.name} 的 Allpage`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px"><h2 style="font-weight:500">加入 ${m.org.name}</h2><p>${m.user.name || m.user.email} 邀请你用 Allpage 给海外客户发方案。</p><p><a href="${link}" style="display:inline-block;background:#0d0d0d;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none">接受邀请</a></p><p style="font-size:13px;color:#5d5d5d">用这个邮箱登录后即可加入。</p></div>`,
    text: `加入 ${m.org.name}：${link}`,
  }, { sent: () => "invite", notSent: failed("invite-not-sent"), unsure: failed("invite-unsure") });
  revalidatePath("/settings");
  redirect(`/settings?saved=${saved}&link=${encodeURIComponent(link)}`);
}

export async function removeMember(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const id = String(formData.get("memberId"));
  if (id === m.member.id) return;
  await db.delete(members).where(and(eq(members.id, id), eq(members.orgId, m.org.id)));
  revalidatePath("/settings");
  redirect("/settings");
}

export async function setRole(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const id = String(formData.get("memberId"));
  const role = formData.get("role") === "admin" ? "admin" : "rep";
  if (id === m.member.id) return;
  await db.update(members).set({ role }).where(and(eq(members.id, id), eq(members.orgId, m.org.id)));
  revalidatePath("/settings");
  redirect("/settings");
}

export async function addChannel(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const type = String(formData.get("type")) as "wecom" | "dingtalk";
  const webhook = String(formData.get("webhook") ?? "").trim();
  const scope = String(formData.get("scope") ?? "me");
  if (!["wecom", "dingtalk"].includes(type) || !/^https:\/\//.test(webhook)) return;
  if (scope === "org" && m.member.role !== "admin") return;
  await db.insert(notifyChannels).values({ orgId: m.org.id, userId: scope === "org" ? null : m.user.id, type, config: { webhook } });
  revalidatePath("/settings/account");
  redirect("/settings/account?saved=channel");
}

export async function removeChannel(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("channelId"));
  const [c] = await db.select().from(notifyChannels).where(and(eq(notifyChannels.id, id), eq(notifyChannels.orgId, m.org.id))).limit(1);
  if (!c) return;
  if (c.userId !== m.user.id && m.member.role !== "admin") return;
  await db.delete(notifyChannels).where(eq(notifyChannels.id, id));
  revalidatePath("/settings/account");
  redirect("/settings/account");
}

export async function toggleEmail(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const enabled = formData.get("enabled") === "on";
  const [existing] = await db.select().from(notifyChannels).where(and(eq(notifyChannels.orgId, m.org.id), eq(notifyChannels.userId, m.user.id), eq(notifyChannels.type, "email"))).limit(1);
  if (existing) await db.update(notifyChannels).set({ enabled }).where(eq(notifyChannels.id, existing.id));
  else await db.insert(notifyChannels).values({ orgId: m.org.id, userId: m.user.id, type: "email", config: {}, enabled });
  revalidatePath("/settings/account");
  redirect("/settings/account?saved=email");
}

export async function testChannel(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const id = String(formData.get("channelId"));
  const [c] = await db.select().from(notifyChannels).where(and(eq(notifyChannels.id, id), eq(notifyChannels.orgId, m.org.id))).limit(1);
  if (!c?.config.webhook) return;
  const body = c.type === "wecom"
    ? { msgtype: "markdown", markdown: { content: `**Allpage 测试消息**\n> 来自 ${m.org.name} · ${m.user.name || m.user.email}\n> 客户打开方案时，提醒会发到这里。` } }
    : { msgtype: "markdown", markdown: { title: "Allpage 测试消息", text: `### Allpage 测试消息\n\n来自 ${m.org.name} · ${m.user.name || m.user.email}\n\n客户打开方案时，提醒会发到这里。` } };
  const result = await postWebhook(c.config.webhook, body, { sent: () => "ok", notSent: testCode, unsure: () => "unsure" });
  redirect(`/settings/account?test=${encodeURIComponent(result)}`);
}

/** Company defaults for new reports (spec 6.9). Org admins only. */
export async function saveDocDefaults(space: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpaceAdmin(space);
  const saved = await saveForm(async (tx) => {
    const [o] = await tx.select().from(orgs).where(eq(orgs.id, m.org.id)).for("update");
    const now = docDefaultFields(o);
    const d = { ...now, ...toWrite(edits, now) };
    const docDefaults: DocDefaults = {
      externalShare: d.externalShare === "on",
      addCollaborators: d.addCollaborators === "manage" ? "manage" : "edit",
      internalOnly: d.internalOnly === "on",
      download: d.download === "edit" ? "edit" : "download",
      watermark: d.watermark === "on",
    };
    const settings = { ...o.settings, docDefaults };
    await tx.update(orgs).set({ settings }).where(eq(orgs.id, o.id));
    return docDefaultFields({ settings });
  });
  if (saved.ok) revalidatePath("/settings/departments");
  return saved;
}
