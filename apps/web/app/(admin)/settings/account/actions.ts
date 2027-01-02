"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { and, eq, ne } from "drizzle-orm";
import { signInAnew, signOut, signsIn, toProvider } from "@/lib/auth";
import { replacePassword, unbind } from "@/lib/account-password";
import { db, withTransaction } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { currentUser, requireMembership, requireSpace, type Membership } from "@/lib/tenant";
import { renamePersonalSpace } from "@/lib/workspace";
import { sendEmail } from "@/lib/email";
import { mailHtml, mailLink } from "@/lib/markup";
import { CommitUnknown, logMail } from "@/lib/errors";
import type { Edits, FormSaved } from "@/lib/form-edits";
import { profileFields } from "@/lib/form-fields";
import { isEdits, saveForm, toWrite } from "@/lib/save-form";
import { errorQuery, msg } from "@/lib/i18n/errors";
import { loginUrl } from "@/lib/next-path";
import { addedAt } from "@/lib/oauth/callback";
import { ALL, offered, PROVIDERS } from "@/lib/oauth/providers";
import { appUrl } from "@/lib/urls";
import { hashUserPassword, verifyUserPassword, PASSWORD_MIN } from "@/lib/password";
import { mailPasswordLink } from "@/lib/password-mail";
import { RESET_MINUTES } from "@/lib/password-reset";
import { accountDoor, tryPassword } from "@/lib/password-tries";
import { tooManyTries } from "@/lib/too-many-tries";
import { isEmail, newEmailChange, normalizeEmail } from "@/lib/account";
import { LANG_COOKIE, parseLang, type Lang } from "@/lib/i18n/core";
import { getI18n } from "@/lib/i18n/server";

const PAGE = "/settings/account";

export async function updateProfile(space: string, edits: Edits): Promise<FormSaved> {
  const m = await requireSpace(space);
  if (!isEdits(edits)) redirect(`${PAGE}?${errorQuery(msg("form.outdated"))}`);
  const saved = await saveForm(async (tx) => {
    const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, m.user.id)).for("update");
    const set = toWrite(edits, profileFields(u));
    const name = set.name?.trim();
    if (name) {
      await tx.update(users).set({ name }).where(eq(users.id, m.user.id));
      await renamePersonalSpace(tx, m.user.id, name);
    }
    return profileFields({ name: name || u.name });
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

/** Keeps with the account what the switch in the bar has already set on this device. */
export async function rememberLanguage(lang: Lang) {
  const user = await currentUser();
  if (user) await db.update(users).set({ lang: parseLang(lang) }).where(eq(users.id, user.id));
}

/** The hash of the current password, once what was typed is found to be that password. Else why not: it is wrong, was wrong too often, here or on the sign-in page, or the account has none. */
async function currentPassword(m: Membership, typed: string): Promise<{ hash: string; version: number } | { refused: "wrong" | "wait" | "none" }> {
  const [u] = await db.select({ passwordHash: users.passwordHash, sessionVersion: users.sessionVersion }).from(users).where(eq(users.id, m.user.id)).limit(1);
  const hash = u?.passwordHash;
  if (!hash) return { refused: "none" };
  const tried = await tryPassword(accountDoor(m.user.email, u.sessionVersion, await headers()), () => verifyUserPassword(typed, hash));
  return tried === "right" ? { hash, version: u.sessionVersion ?? 0 } : { refused: tried === "wrong" ? "wrong" : "wait" };
}

/** The account, if its password is still the one that was just checked: another device or a sign-in link may have ended it meanwhile. */
const sameSince = (userId: string, checked: { hash: string }) => and(eq(users.id, userId), eq(users.passwordHash, checked.hash));

/** Signs every other device out: their sign-ins were made at an earlier version. With `revoke` ticked it also revokes the account's access tokens, in every space. */
export async function setPassword(formData: FormData) {
  const m = await requireMembership();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const current = await currentPassword(m, String(formData.get("current") ?? ""));
  if ("refused" in current) redirect(`${PAGE}?pw=${current.refused}`);
  if (password.length < PASSWORD_MIN) redirect(`${PAGE}?pw=short`);
  if (password !== confirm) redirect(`${PAGE}?pw=mismatch`);
  const passwordHash = await hashUserPassword(password);
  const changed = await withTransaction(async (tx) => {
    const [u] = await tx.select({ id: users.id }).from(users).where(sameSince(m.user.id, current)).for("update");
    if (u) await replacePassword(tx, u.id, passwordHash, { tokens: formData.has("revoke"), providers: formData.has("unbind") });
    return !!u;
  }).catch(async (e) => {
    if (e instanceof CommitUnknown) redirect(await signInAnew(PAGE, "unknown"));
    throw e;
  });
  if (!changed) redirect(`${PAGE}?pw=wrong`);
  if (!(await signsIn(m.user.email, password))) redirect(await signInAnew(PAGE, "changed")); // this sign-in is over too
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=password`);
}

/** Adds Google or Microsoft to the account: after the password, on to their page. lib/oauth/callback does the rest when they come back. */
export async function bindProvider(formData: FormData) {
  const m = await requireMembership(), by = offered(await headers()).find((p) => p === formData.get("by"));
  if (!by) redirect(PAGE);
  const current = await currentPassword(m, String(formData.get("current") ?? ""));
  if ("refused" in current) redirect(`${PAGE}?link=${current.refused}&by=${by}`);
  const page = await toProvider(by, addedAt(by), { user: m.user.id, version: current.version });
  if (!page) redirect(`${PAGE}?link=down&by=${by}`);
  redirect(page.href);
}

/** Takes Google or Microsoft off the account. The password that was just typed is the way in that is left. */
export async function unbindProvider(formData: FormData) {
  const m = await requireMembership(), by = ALL.find((p) => p === formData.get("by"));
  if (!by) redirect(PAGE);
  const password = String(formData.get("current") ?? ""), current = await currentPassword(m, password);
  if ("refused" in current) redirect(`${PAGE}?link=${current.refused}&by=${by}`);
  const done = await withTransaction(async (tx) => {
    const [u] = await tx.select({ id: users.id }).from(users).where(sameSince(m.user.id, current)).for("update");
    if (u) await unbind(tx, u.id, PROVIDERS[by].authJs);
    return !!u;
  }).catch(async (e) => {
    if (e instanceof CommitUnknown) {
      await signOut({ redirect: false });
      redirect(loginUrl(PAGE, { oauth: "unbind-unknown", by }));
    }
    throw e;
  });
  if (!done) redirect(`${PAGE}?link=wrong&by=${by}`);
  if (!(await signsIn(m.user.email, password))) {
    await signOut({ redirect: false });
    redirect(loginUrl(PAGE));
  }
  revalidatePath(PAGE);
  redirect(`${PAGE}?saved=unlinked&by=${by}`);
}

/** Mails the link that sets an account's first password to its sign-in address. What to say about the mail. */
export async function sendPasswordLink(): Promise<{ sent: boolean; says: string }> {
  const m = await requireMembership();
  if ((await currentUser())?.passwordHash) redirect(PAGE); // set since the page was opened
  const mail = await mailPasswordLink(m.user.email, PAGE, "account"), { lang, t } = await getI18n();
  if (typeof mail === "object") return { sent: false, says: tooManyTries(lang, mail.wait, "reset") };
  return { sent: mail === "sent", says: {
    sent: t("邮件已发到 {email}。打开里面的链接就能设置密码，{n} 分钟内有效，只能用一次。没有收到？先看看垃圾邮件。", { email: m.user.email, n: RESET_MINUTES }),
    "not sent": t("设置密码的邮件没有发出去，密码还没有设置。请稍后再试。"),
    unsure: t("不确定设置密码的邮件有没有发出去。请先看看邮箱，也看看垃圾邮件；没有收到再重试。"),
  }[mail] };
}

/** Sends a confirmation link to the new address. The sign-in email changes only when the button on the page it opens is pressed. */
export async function requestEmailChange(formData: FormData) {
  const m = await requireMembership();
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const current = await currentPassword(m, String(formData.get("current") ?? ""));
  if ("refused" in current) redirect(`${PAGE}?em=${current.refused}`);
  if (!isEmail(email)) redirect(`${PAGE}?em=invalid`);
  if (email === normalizeEmail(m.user.email)) redirect(`${PAGE}?em=same`);
  const [taken] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), ne(users.id, m.user.id))).limit(1);
  if (taken) redirect(`${PAGE}?em=taken`);

  const { token, hash, expiresAt } = newEmailChange(new Date());
  const asked = await db.update(users).set({ pendingEmail: email, pendingEmailHash: hash, pendingEmailExpires: expiresAt }).where(sameSince(m.user.id, current)).returning();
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
