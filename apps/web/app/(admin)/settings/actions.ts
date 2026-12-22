"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, members, notifyChannels, orgs } from "@/lib/db/schema";
import { requireSpace, requireSpaceAdmin } from "@/lib/tenant";
import { token } from "@/lib/ids";
import { sendEmail } from "@/lib/email";
import { logFailure, withCode } from "@/lib/errors";
import { postWebhook } from "@/lib/webhook";
import { appUrl } from "@/lib/urls";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import { parseTheme } from "@webdeck/deck";
import type { DocDefaults } from "@/lib/slides/types";

export async function updateBrand(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const s = (k: string) => String(formData.get(k) ?? "").trim();
  const name = s("name") || m.org.name;
  // filling in a company turns a personal space into that company's
  const personalOf = s("companyName") || name !== m.org.name ? undefined : m.org.settings.personalOf;
  await db.update(orgs).set({
    name,
    brand: { ...m.org.brand, companyName: s("companyName"), primary: s("primary") || DEFAULT_BRAND.primary, secondary: s("secondary") || DEFAULT_BRAND.secondary, website: s("website") },
    settings: { ...m.org.settings, personalOf, repeatNotifyMinutes: Math.max(0, parseInt(s("repeatNotifyMinutes") || "60", 10) || 60), defaultLang: s("defaultLang") || "en", defaultTheme: parseTheme(s("defaultTheme"), m.org.settings.defaultTheme, "vault") },
  }).where(eq(orgs.id, m.org.id));
  revalidatePath("/settings");
  redirect("/settings?saved=brand");
}

export async function invite(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = formData.get("role") === "admin" ? "admin" : "rep";
  if (!email) return;
  const [inv] = await db.insert(invites).values({ orgId: m.org.id, email, role, token: token() }).returning();
  const link = appUrl(`/onboarding?invite=${inv.token}`);
  const failed = (saved: string) => (why: string) => {
    logFailure("invite mail", withCode(new Error("not sent, or may not have been"), why));
    return saved;
  };
  const saved = await sendEmail({
    to: email, subject: `${m.user.name || m.user.email} 邀请你加入 ${m.org.name} 的 WebDeck`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px"><h2 style="font-weight:500">加入 ${m.org.name}</h2><p>${m.user.name || m.user.email} 邀请你用 WebDeck 给海外客户发方案。</p><p><a href="${link}" style="display:inline-block;background:#0d0d0d;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none">接受邀请</a></p><p style="font-size:13px;color:#5d5d5d">用这个邮箱登录后即可加入。</p></div>`,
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
    ? { msgtype: "markdown", markdown: { content: `**WebDeck 测试消息**\n> 来自 ${m.org.name} · ${m.user.name || m.user.email}\n> 客户打开方案时，提醒会发到这里。` } }
    : { msgtype: "markdown", markdown: { title: "WebDeck 测试消息", text: `### WebDeck 测试消息\n\n来自 ${m.org.name} · ${m.user.name || m.user.email}\n\n客户打开方案时，提醒会发到这里。` } };
  const result = (await postWebhook(c.config.webhook, body)) ?? "ok";
  redirect(`/settings/account?test=${encodeURIComponent(result)}`);
}

/** Company defaults for new reports (spec 6.9). Org admins only. */
export async function saveDocDefaults(space: string, input: DocDefaults) {
  const m = await requireSpaceAdmin(space);
  const docDefaults: DocDefaults = {
    externalShare: !!input.externalShare,
    addCollaborators: input.addCollaborators === "manage" ? "manage" : "edit",
    internalOnly: !!input.internalOnly,
    download: input.download === "edit" ? "edit" : "download",
    watermark: !!input.watermark,
  };
  await db.update(orgs).set({ settings: { ...m.org.settings, docDefaults } }).where(eq(orgs.id, m.org.id));
  revalidatePath("/settings/departments");
}
