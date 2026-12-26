"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { eq } from "drizzle-orm";
import { isEmail, normalizeEmail } from "@/lib/account";
import { MustWait, signIn, signOut, signsIn } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { canMail, sendEmail } from "@/lib/email";
import { logFailure, logMail } from "@/lib/errors";
import { getI18n, getLang } from "@/lib/i18n/server";
import { mailHtml, mailLink } from "@/lib/markup";
import { loginUrl, safeNext } from "@/lib/next-path";
import { hashUserPassword, PASSWORD_MIN } from "@/lib/password";
import { newReset, RESET_MINUTES, resetPassword } from "@/lib/password-reset";
import { accountDoor, countResetMail, forgetTries } from "@/lib/password-tries";
import { tooManyTries } from "@/lib/too-many-tries";
import { appUrl } from "@/lib/urls";

/** Why a form came back, and what was typed. Never the passwords, and nothing of it goes into the address. */
export type LoginState = { error: string; email: string; name?: string } | null;

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

/**
 * Sends the sign-in mail; null when it was sent, else what to say. Auth.js throws its own errors. Any other error, which here is
 * an address it does not take, comes back as the address of the error page.
 */
async function linkNotSent(email: string, redirectTo: string): Promise<string | null> {
  try {
    const to = new URL(await signIn("resend", { email, redirectTo, redirect: false }));
    if (to.pathname.endsWith("/verify-request")) return null;
    if (to.searchParams.has("error")) return "登录邮件没有发出去。请检查邮箱地址是否正确。";
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    if ("unsure" in e && e.unsure) return "不确定登录邮件有没有发出去。请先看看邮箱，也看看垃圾邮件；没有收到再重试。";
  }
  return "登录邮件没有发出去。可以再试一次；如果设过密码，也可以改用密码登录。";
}

export async function sendLink(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email"));
  const error = await linkNotSent(email, safeNext(formData.get("next")));
  if (error) return { error, email };
  redirect("/login?sent=1");
}

/** Signs in; null when that worked, else what to say. */
async function notSignedIn(email: string, password: string): Promise<string | null> {
  try {
    await signIn("password", { email, password, redirect: false });
    return null;
  } catch (e) {
    if (e instanceof MustWait) return tooManyTries(await getLang(), e.minutes, canMail() ? "mail" : "wait");
    if (e instanceof AuthError) return "邮箱或密码不正确。";
    throw e;
  }
}

export async function passwordLogin(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email"));
  const error = await notSignedIn(email, field(formData, "password"));
  if (error) return { error, email };
  redirect(safeNext(formData.get("next")));
}

/** Why the new password typed twice cannot be one, or null. */
function passwordRefused(formData: FormData): string | null {
  const password = field(formData, "password");
  if (password.length < PASSWORD_MIN) return "密码至少 {n} 位。";
  return password === field(formData, "confirm") ? null : "两次输入的密码不一致。";
}

export async function register(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email"));
  const name = field(formData, "name").trim();
  const password = field(formData, "password");
  const back = (error: string): LoginState => ({ error, email, name });
  if (!isEmail(email) || !password) return back("请填写有效的邮箱和密码。");
  const refused = passwordRefused(formData);
  if (refused) return back(refused);
  const [created] = await db.insert(users).values({ email, name: name || null, passwordHash: await hashUserPassword(password) })
    .onConflictDoNothing({ target: users.email }).returning();
  if (!created) {
    const [existing] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, email)).limit(1);
    return back(existing?.passwordHash ? "这个邮箱已经注册过了，请直接登录。" : "这个邮箱之前用邮件链接登录过。请先用邮件链接登录，再到「设置」里设置密码。");
  }
  await forgetTries(accountDoor(email, 0, await headers()));
  await signIn("password", { email, password, redirect: false });
  redirect(safeNext(formData.get("next")));
}

const RESET_NOT_SENT = "重设密码的邮件没有发出去。请稍后再试。";
const RESET_UNSURE = "不确定重设密码的邮件有没有发出去。请先看看邮箱，也看看垃圾邮件；没有收到再重试。";

/**
 * Mails a link that sets a new password; null when that was sent, else what to say. An address without an account gets a mail too,
 * which says so: whether a mail went out can then be told truthfully, and tells nobody which addresses have accounts.
 */
async function resetNotSent(email: string, next: string): Promise<string | null> {
  const { t, lang } = await getI18n();
  const wait = await countResetMail(email, await headers());
  if (wait) return tooManyTries(lang, wait, "reset");
  const token = await newReset(email);
  const link = appUrl(loginUrl(next, token ? { mode: "reset", token } : { mode: "register" }) as `/${string}`);
  const [title, button, note] = token
    ? [t("点击下面的按钮设置新密码"), t("设置新密码"), t("链接 {n} 分钟内有效，只能用一次。如果不是你本人操作，忽略这封邮件即可，密码不会改变。", { n: RESET_MINUTES })]
    : [t("这个邮箱还没有 Allpage 账号"), t("注册新账号"), t("有人为这个邮箱申请了重设密码。你可能是用别的邮箱注册的。如果不是你本人操作，忽略这封邮件即可。")];
  const failed = (said: string) => (why: string) => { logMail("password reset mail", why); return said; };
  return sendEmail<string | null>({
    to: email,
    subject: t("重设 Allpage 密码"),
    // theme-lint:off — email HTML, not workspace UI
    html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
      <p style="font-size:14px;color:#555">Allpage</p>
      <h2 style="font-weight:500">${title}</h2>
      <p>${mailLink(link, "display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none", button)}</p>
      <p style="font-size:13px;color:#777">${note}</p>
    </div>`,
    // theme-lint:on
    text: `${title}\n${link}\n${note}`,
  }, { sent: () => null, notSent: failed(RESET_NOT_SENT), unsure: failed(RESET_UNSURE) });
}

export async function sendReset(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email")), next = safeNext(formData.get("next"));
  if (!isEmail(email)) return { error: "请填写有效的邮箱。", email };
  if (!canMail() && process.env.VERCEL) {
    logFailure("mail is not configured: RESEND_API_KEY is not set");
    return { error: RESET_NOT_SENT, email };
  }
  const error = await resetNotSent(email, next).catch((e) => { logFailure("password reset", e); return RESET_NOT_SENT; });
  if (error) return { error, email };
  redirect(loginUrl(next, { sent: "reset" }));
}

export async function setNewPassword(_: LoginState, formData: FormData): Promise<LoginState> {
  const next = safeNext(formData.get("next")), password = field(formData, "password");
  const refused = passwordRefused(formData);
  if (refused) return { error: refused, email: "" };
  const email = await resetPassword(field(formData, "token"), password);
  if (!email) redirect(loginUrl(next, { mode: "forgot", error: "1" }));
  if (await signsIn(email, password)) redirect(next);
  await signOut({ redirect: false }); // whoever was signed in here before: the sign-in page would send them on
  redirect(loginUrl(next, { pw: "changed" }));
}
