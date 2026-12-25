"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { signOut, signsIn } from "@/lib/auth";
import { db } from "@/lib/db";
import { members, users } from "@/lib/db/schema";
import { requireMembership, requireSpace } from "@/lib/tenant";
import { renamePersonalSpace } from "@/lib/workspace";
import { sendEmail } from "@/lib/email";
import { mailHtml, mailLink } from "@/lib/markup";
import { logMail, UserError } from "@/lib/errors";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { profileFields } from "@/lib/form-fields";
import { isEdits, saveForm, toWrite } from "@/lib/save-form";
import { errorQuery, msg } from "@/lib/i18n/errors";
import { loginUrl } from "@/lib/next-path";
import { appUrl } from "@/lib/urls";
import { hashUserPassword, verifyUserPassword, PASSWORD_MIN } from "@/lib/password";
import { accountDoor, tryPassword } from "@/lib/password-tries";
import { isEmail, newEmailChange, normalizeEmail } from "@/lib/account";
import { LANG_COOKIE, parseLang } from "@/lib/i18n/core";

const PAGE = "/settings/account";

export async function updateProfile(space: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpace(space);
  if (!isEdits(edits)) redirect(`${PAGE}?${errorQuery(msg("form.outdated"))}`);
  const saved = await saveForm(async (tx) => {
    const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, m.user.id)).for("update");
    const [member] = await tx.select({ title: members.title }).from(members).where(eq(members.id, m.member.id)).for("update");
    if (!member) throw new UserError(msg("space.left"));
    const set = toWrite(edits, profileFields(u, member));
    const name = set.name?.trim();
    if (name) {
      await tx.update(users).set({ name }).where(eq(users.id, m.user.id));
      await renamePersonalSpace(tx, m.user.id, name);
    }
    const title = "title" in set ? set.title.trim() || null : member.title;
    await tx.update(members).set({ title }).where(eq(members.id, m.member.id));
    return profileFields({ name: name || u.name }, { title });
  });
  if (saved.ok) revalidatePath(PAGE);
  return saved;
}

export async function setLanguage(formData: FormData) {
  const m = await requireMembership();
  const lang = parseLang(String(formData.get("lang") ?? ""));
  await db.update(users).set({ lang }).where(eq(users.id, m.user.id));
  (await cookies()).set(LANG_COOKIE, lang, { path: "/", maxAge: 31536000, sameSite: "lax" });
  revalidatePath("/", "layout");
  redirect(`${PAGE}?saved=lang`);
}

/** Why the current password someone typed does not count: it is wrong, or was wrong too often, here or on the sign-in page. Null when it does, or the account has none. */
async function currentRefused(email: string | null, u: { passwordHash: string | null; sessionVersion: number | null } | undefined, typed: string): Promise<"wrong" | "wait" | null> {
  const passwordHash = u?.passwordHash;
  if (!passwordHash) return null;
  const tried = await tryPassword(accountDoor(email, u.sessionVersion, await headers()), () => verifyUserPassword(typed, passwordHash));
  return tried === "right" ? null : tried === "wrong" ? "wrong" : "wait";
}

/** The account, if its password is still the one that was just checked: another device or a sign-in link may have ended it meanwhile. */
const sameSince = (userId: string, passwordHash: string | null | undefined) => and(eq(users.id, userId), passwordHash ? eq(users.passwordHash, passwordHash) : isNull(users.passwordHash));

/** Signs every other device out: their sign-ins were made at an earlier version. */
export async function setPassword(formData: FormData) {
  const m = await requireMembership();
  const current = String(formData.get("current") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const [u] = await db.select({ passwordHash: users.passwordHash, sessionVersion: users.sessionVersion }).from(users).where(eq(users.id, m.user.id)).limit(1);
  const unchanged = sameSince(m.user.id, u?.passwordHash), refused = await currentRefused(m.user.email, u, current);
  if (refused) redirect(`${PAGE}?pw=${refused}`);
  if (password.length < PASSWORD_MIN) redirect(`${PAGE}?pw=short`);
  if (password !== confirm) redirect(`${PAGE}?pw=mismatch`);
  const changed = await db.update(users).set({ passwordHash: await hashUserPassword(password), sessionVersion: sql`coalesce(${users.sessionVersion}, 0) + 1` })
    .where(unchanged).returning();
  if (!changed.length) redirect(`${PAGE}?pw=wrong`);
  if (!(await signsIn(m.user.email, password))) {
    await signOut({ redirect: false }); // this sign-in is over too; without its cookie the sign-in page needs no database
    redirect(loginUrl(PAGE, { pw: "changed" }));
  }
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=password`);
}

/** Sends a confirmation link to the new address. The sign-in email changes only when the button on the page it opens is pressed. */
export async function requestEmailChange(formData: FormData) {
  const m = await requireMembership();
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const [u] = await db.select({ passwordHash: users.passwordHash, sessionVersion: users.sessionVersion }).from(users).where(eq(users.id, m.user.id)).limit(1);
  const unchanged = sameSince(m.user.id, u?.passwordHash), refused = await currentRefused(m.user.email, u, String(formData.get("current") ?? ""));
  if (refused) redirect(`${PAGE}?em=${refused}`);
  if (!isEmail(email)) redirect(`${PAGE}?em=invalid`);
  if (email === normalizeEmail(m.user.email)) redirect(`${PAGE}?em=same`);
  const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, m.user.id))).limit(1);
  if (taken) redirect(`${PAGE}?em=taken`);

  const { token, hash, expiresAt } = newEmailChange(new Date());
  const asked = await db.update(users).set({ pendingEmail: email, pendingEmailHash: hash, pendingEmailExpires: expiresAt }).where(unchanged).returning();
  if (!asked.length) redirect(`${PAGE}?em=wrong`);
  const link = appUrl(`/api/account/confirm-email?token=${token}`);
  const failed = (em: string) => (why: string) => {
    logMail("confirmation to the new sign-in address", why);
    return em;
  };
  const em = await sendEmail({
    to: email,
    subject: "确认你的 Allpage 登录邮箱",
    // theme-lint:off — email HTML, not workspace UI
    html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
      <p style="font-size:14px;color:#555">Allpage</p>
      <h2 style="font-weight:500">确认新的登录邮箱</h2>
      <p>${m.user.name || m.user.email} 想把 Allpage 的登录邮箱改成这个地址。</p>
      <p>${mailLink(link, "display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none", "确认修改")}</p>
      <p style="font-size:13px;color:#777">链接 24 小时内有效。如果不是你本人操作，忽略这封邮件即可，登录邮箱不会改变。</p>
    </div>`,
    // theme-lint:on
    text: `确认新的 Allpage 登录邮箱：${link}`,
  }, { sent: () => "sent", notSent: failed("send"), unsure: failed("unsure") });
  revalidatePath(PAGE);
  redirect(`${PAGE}?em=${em}`);
}

export async function cancelEmailChange() {
  const m = await requireMembership();
  await db.update(users).set({ pendingEmail: null, pendingEmailHash: null, pendingEmailExpires: null }).where(eq(users.id, m.user.id));
  revalidatePath(PAGE);
  redirect(PAGE);
}
