"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, members, notifyChannels, orgs } from "@/lib/db/schema";
import { requireSpace, requireSpaceAdmin, type Membership } from "@/lib/tenant";
import { leaveOrg } from "@/lib/workspace";
import { setMailAlerts } from "@/lib/notify";
import { freshInvite, INVITE_DAYS, inviteEnds, inviteLink, type Invite } from "@/lib/invites";
import { sendEmail } from "@/lib/email";
import { mailHtml, mailLink, oneLine, robotText } from "@/lib/markup";
import { logMail } from "@/lib/errors";
import { DINGTALK_REFUSED, isRobot, mayManageRobot, postRobot, robotAddress, TEST_TITLE, testCode, WRONG_ADDRESS } from "@/lib/webhook";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import type { DocDefaults } from "@/lib/slides/types";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { brandFields, docDefaultFields } from "@/lib/form-fields";
import { isEdits, saveForm, toWrite } from "@/lib/save-form";
import { dayIn } from "@/lib/i18n/core";
import { errorQuery, msg } from "@/lib/i18n/errors";
import { getTimeZone } from "@/lib/i18n/server";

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
  const [inv] = await db.insert(invites).values({ orgId: m.org.id, email, role, ...freshInvite(new Date()) }).returning();
  await mailInvite(m, inv);
}

/** Mails an invitation and leads back to the settings page, which shows the link for the admin to pass on. */
async function mailInvite(m: Membership, inv: Invite): Promise<never> {
  const link = inviteLink(inv.token), lasts = `链接 ${INVITE_DAYS} 天内有效，到 ${dayIn(await getTimeZone(), inviteEnds(inv))} 为止。`;
  const who = "要用收到这封邮件的邮箱登录或注册，才能加入。";
  const failed = (saved: string) => (why: string) => {
    logMail("invite mail", why);
    return saved;
  };
  const saved = await sendEmail({
    to: inv.email, subject: `${m.user.name || m.user.email} 邀请你加入 ${m.org.name} 的 Allpage`,
    html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px"><h2 style="font-weight:500">加入 ${m.org.name}</h2><p>${m.user.name || m.user.email} 邀请你用 Allpage 给海外客户发方案。</p><p>${mailLink(link, "display:inline-block;background:#0d0d0d;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none", "接受邀请")}</p><p style="font-size:13px;color:#5d5d5d">${who}${lasts}</p></div>`,
    text: `加入 ${oneLine(m.org.name)}：${link}\n${who}${lasts}`,
  }, { sent: () => "invite", notSent: failed("invite-not-sent"), unsure: failed("invite-unsure") });
  revalidatePath("/settings");
  redirect(`/settings?saved=${saved}&invite=${inv.id}`);
}

/** The invitation a form names, while it is open and of this company. */
const openInvite = (m: Membership, formData: FormData) =>
  and(eq(invites.id, String(formData.get("inviteId"))), eq(invites.orgId, m.org.id), isNull(invites.acceptedAt));
const inviteClosed = () => redirect(`/settings?${errorQuery(msg("invite.closed"))}`);

/** Makes it a new invitation with a new link, so the one sent before stops working. */
export async function resendInvite(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const [inv] = await db.update(invites).set(freshInvite(new Date())).where(openInvite(m, formData)).returning();
  if (!inv) return inviteClosed();
  await mailInvite(m, inv);
}

export async function withdrawInvite(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const [gone] = await db.delete(invites).where(openInvite(m, formData)).returning({ id: invites.id });
  if (!gone) return inviteClosed();
  revalidatePath("/settings");
  redirect("/settings");
}

export async function removeMember(space: string, formData: FormData) {
  const m = await requireSpaceAdmin(space);
  const id = String(formData.get("memberId"));
  if (id === m.member.id) return;
  await leaveOrg(m.org.id, id);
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
  const type = String(formData.get("type"));
  const webhook = String(formData.get("webhook") ?? "").trim();
  const scope = String(formData.get("scope") ?? "me");
  if (!isRobot(type)) return;
  if (!robotAddress(type, webhook)) redirect(`/settings/account?${errorQuery(msg(`robot.${type}`))}`);
  if (scope === "org" && m.member.role !== "admin") return;
  await db.insert(notifyChannels).values({ orgId: m.org.id, userId: scope === "org" ? null : m.user.id, type, config: { webhook } });
  revalidatePath("/settings/account");
  redirect("/settings/account?saved=channel");
}

/** The robot a form names, for its owner or an admin; anyone else is told that it is not theirs. */
async function managedRobot(m: Awaited<ReturnType<typeof requireSpace>>, formData: FormData) {
  const [c] = await db.select().from(notifyChannels).where(and(eq(notifyChannels.id, String(formData.get("channelId"))), eq(notifyChannels.orgId, m.org.id))).limit(1);
  if (c && !mayManageRobot(c, m)) redirect(`/settings/account?${errorQuery(msg("forbidden"))}`);
  return c;
}

export async function removeChannel(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const c = await managedRobot(m, formData);
  if (!c) return;
  await db.delete(notifyChannels).where(eq(notifyChannels.id, c.id));
  revalidatePath("/settings/account");
  redirect("/settings/account");
}

export async function toggleEmail(space: string, formData: FormData) {
  const m = await requireSpace(space);
  await setMailAlerts(m.org.id, m.user.id, formData.get("enabled") === "on");
  revalidatePath("/settings/account");
  redirect("/settings/account?saved=email");
}

export async function testChannel(space: string, formData: FormData) {
  const m = await requireSpace(space);
  const c = await managedRobot(m, formData);
  if (!c?.config.webhook) return;
  const from = robotText`来自 ${m.org.name} · ${m.user.name || m.user.email}`, what = "客户打开方案时，提醒会发到这里。";
  const body = c.type === "wecom" ? robotText`> ${from}\n> ${what}` : robotText`${from}\n\n${what}`;
  const result = await postRobot(c.type, c.config.webhook, { title: TEST_TITLE, body }, { sent: () => "ok", notSent: (why) => (why === WRONG_ADDRESS ? why : testCode(why)), unsure: () => "unsure" });
  if (result === WRONG_ADDRESS) redirect(`/settings/account?${errorQuery(msg(WRONG_ADDRESS))}`);
  if (c.type === "dingtalk" && result === DINGTALK_REFUSED) redirect(`/settings/account?${errorQuery(msg("robot.refused"))}`);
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
