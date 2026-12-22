"use server";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { eq } from "drizzle-orm";
import { isEmail, normalizeEmail } from "@/lib/account";
import { signIn } from "@/lib/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { safeNext } from "@/lib/next-path";
import { hashUserPassword, PASSWORD_MIN } from "@/lib/password";

/** Why a form came back, and what was typed. Never the passwords, and nothing of it goes into the address. */
export type LoginState = { error: string; email: string; name?: string } | null;

const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");

export async function sendLink(formData: FormData) {
  const email = normalizeEmail(field(formData, "email"));
  if (!email) return;
  await signIn("resend", { email, redirectTo: safeNext(formData.get("next")), redirect: false });
  redirect("/login?sent=1");
}

/** Signs in; false when the email and password do not match an account. */
async function passwordSignIn(email: string, password: string): Promise<boolean> {
  try {
    await signIn("password", { email, password, redirect: false });
    return true;
  } catch (e) {
    if (e instanceof AuthError) return false;
    throw e;
  }
}

export async function passwordLogin(_: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(field(formData, "email"));
  if (!(await passwordSignIn(email, field(formData, "password")))) return { error: "邮箱或密码不正确。", email };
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
  await signIn("password", { email, password, redirect: false });
  redirect(safeNext(formData.get("next")));
}
