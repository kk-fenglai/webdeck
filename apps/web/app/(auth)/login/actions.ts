"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { eq } from "drizzle-orm";
import { isEmail, normalizeEmail } from "@/lib/account";
import { MustWait, signIn } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { canMail } from "@/lib/email";
import { getLang } from "@/lib/i18n/server";
import { safeNext } from "@/lib/next-path";
import { hashUserPassword, PASSWORD_MIN } from "@/lib/password";
import { forgetTries } from "@/lib/password-tries";
import { tooManyTries } from "@/lib/too-many-tries";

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

export async function register(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email"));
  const name = field(formData, "name").trim();
  const password = field(formData, "password");
  const back = (error: string): LoginState => ({ error, email, name });
  if (!isEmail(email) || !password) return back("请填写有效的邮箱和密码。");
  if (password.length < PASSWORD_MIN) return back("密码至少 {n} 位。");
  if (password !== field(formData, "confirm")) return back("两次输入的密码不一致。");
  const [created] = await db.insert(users).values({ email, name: name || null, passwordHash: await hashUserPassword(password) })
    .onConflictDoNothing({ target: users.email }).returning();
  if (!created) {
    const [existing] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, email)).limit(1);
    return back(existing?.passwordHash ? "这个邮箱已经注册过了，请直接登录。" : "这个邮箱之前用邮件链接登录过。请先用邮件链接登录，再到「设置」里设置密码。");
  }
  await forgetTries({ door: "account", id: email, headers: await headers() });
  await signIn("password", { email, password, redirect: false });
  redirect(safeNext(formData.get("next")));
}
