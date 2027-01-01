"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { eq } from "drizzle-orm";
import { isEmail, normalizeEmail } from "@/lib/account";
import { isSuspended, SUSPENDED_MESSAGE } from "@/lib/account-status";
import { AccountSuspended, MustWait, signIn, signOut, signsIn, toProvider } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { canMail } from "@/lib/email";
import { getLang } from "@/lib/i18n/server";
import { loginUrl, safeNext } from "@/lib/next-path";
import { offered, PROVIDERS } from "@/lib/oauth/providers";
import { hashUserPassword, PASSWORD_MIN } from "@/lib/password";
import { mailPasswordLink } from "@/lib/password-mail";
import { resetPassword } from "@/lib/password-reset";
import { accountDoor, forgetTries } from "@/lib/password-tries";
import { tooManyTries } from "@/lib/too-many-tries";

/** Why a form came back, and what was typed. Never the passwords, and nothing of it goes into the address. */
export type LoginState = { error: string; email: string; name?: string; who?: string } | null;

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
  if (isEmail(email)) {
    try {
      const [u] = await db.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.email, email)).limit(1);
      // Do not send mail or disclose suspension to an unauthenticated caller.
      if (isSuspended(u)) redirect("/login?sent=1");
    } catch (e) {
      if ((e as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw e;
      // Fall through to linkNotSent so database refusal uses its existing error handling.
    }
  }
  const error = await linkNotSent(email, safeNext(formData.get("next")));
  if (error) return { error, email };
  redirect("/login?sent=1");
}

const WRONG = "邮箱或密码不正确。";
/** Signs in; null when that worked, else what to say. */
async function notSignedIn(email: string, password: string): Promise<string | null> {
  try {
    await signIn("password", { email, password, redirect: false });
    return null;
  } catch (e) {
    if (e instanceof AccountSuspended) return SUSPENDED_MESSAGE;
    if (e instanceof MustWait) return tooManyTries(await getLang(), e.minutes, canMail() ? "mail" : "wait");
    if (e instanceof AuthError) return WRONG;
    throw e;
  }
}

export async function passwordLogin(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email"));
  const error = await notSignedIn(email, field(formData, "password"));
  const here = offered(await headers());
  // the same words for every address, so that they say nothing about it
  if (error === WRONG && here.length) return { error: "邮箱或密码不正确。如果以前用 {who} 登录，请点下方对应的按钮。", email, who: here.map((by) => PROVIDERS[by].name).join((await getLang()) === "zh" ? " 或 " : " or ") };
  if (error) return { error, email };
  redirect(safeNext(formData.get("next")));
}

/** On to Google or Microsoft, and from there back to `next`. */
export async function continueWith(formData: FormData): Promise<void> {
  const next = safeNext(formData.get("next")), by = offered(await headers()).find((p) => p === formData.get("by"));
  if (!by) redirect(loginUrl(next));
  const page = await toProvider(by, next);
  redirect(page?.href ?? loginUrl(next, { oauth: "down", by }));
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
    if (existing?.passwordHash) return back("这个邮箱已经注册过了，请直接登录。");
    return back(offered(await headers()).length ? "这个邮箱已有账号，但还没有密码。请点你以前用的那个按钮登录，或者到登录页点「忘记密码？」，用邮件里的链接设置。" : "这个邮箱已有账号，但还没有密码。请到登录页点「忘记密码？」，用邮件里的链接设置。");
  }
  await forgetTries(accountDoor(email, 0, await headers()));
  await signIn("password", { email, password, redirect: false });
  redirect(safeNext(formData.get("next")));
}

const RESET_NOT_SENT = "重设密码的邮件没有发出去。请稍后再试。";
const RESET_UNSURE = "不确定重设密码的邮件有没有发出去。请先看看邮箱，也看看垃圾邮件；没有收到再重试。";

export async function sendReset(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email")), next = safeNext(formData.get("next"));
  if (!isEmail(email)) return { error: "请填写有效的邮箱。", email };
  const mail = await mailPasswordLink(email, next);
  if (mail !== "sent") return { error: typeof mail === "object" ? tooManyTries(await getLang(), mail.wait, "reset") : mail === "unsure" ? RESET_UNSURE : RESET_NOT_SENT, email };
  redirect(loginUrl(next, { sent: "reset" }));
}

export async function setNewPassword(_: LoginState, formData: FormData): Promise<LoginState> {
  const next = safeNext(formData.get("next")), password = field(formData, "password");
  const refused = passwordRefused(formData);
  if (refused) return { error: refused, email: "" };
  const email = await resetPassword(field(formData, "token"), password, { tokens: formData.has("revoke"), providers: formData.has("unbind") });
  if (!email) redirect(loginUrl(next, { mode: "forgot", error: "1" }));
  if (await signsIn(email, password)) redirect(next);
  await signOut({ redirect: false }); // whoever was signed in here before: the sign-in page would send them on
  redirect(loginUrl(next, { pw: "changed" }));
}
