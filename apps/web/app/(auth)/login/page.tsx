import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { eq } from "drizzle-orm";
import { signIn } from "@/lib/auth";
import { currentUser } from "@/lib/tenant";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { hashUserPassword, PASSWORD_MIN } from "@/lib/password";
import { Field } from "@/components/ui";
import { LogoMark, Wordmark } from "@/components/brand";
import { LangSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata() { return { title: (await getI18n()).t("登录") }; }

type Mode = "password" | "register" | "link";
type SP = { sent?: string; error?: string; next?: string; mode?: string; email?: string };

/** Only allow same-site relative paths after login. */
function safeNext(v: unknown) {
  const s = String(v ?? "/dashboard");
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : "/dashboard";
}

const ERRORS: Record<string, string> = {
  "1": "登录链接无效或已过期，请重新发送。",
  cred: "邮箱或密码不正确。",
  exists: "这个邮箱已经注册过了，请直接登录。",
  linkonly: "这个邮箱之前用邮件链接登录过。请先用邮件链接登录，再到「设置」里设置密码。",
  short: "密码至少 {n} 位。",
  mismatch: "两次输入的密码不一致。",
  invalid: "请填写有效的邮箱和密码。",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t } = await getI18n();
  const next = safeNext(sp.next);
  if (await currentUser()) redirect(next);
  const mode: Mode = sp.mode === "register" || sp.mode === "link" ? sp.mode : "password";

  const back = (m: Mode, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ ...(m !== "password" ? { mode: m } : {}), ...(next !== "/dashboard" ? { next } : {}), ...extra });
    const s = q.toString();
    return `/login${s ? `?${s}` : ""}`;
  };

  async function sendLink(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const to = safeNext(formData.get("next"));
    if (!email) return;
    await signIn("resend", { email, redirectTo: to, redirect: false });
    redirect("/login?sent=1");
  }

  async function passwordLogin(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const password = String(formData.get("password") ?? "");
    const to = safeNext(formData.get("next"));
    const fail = `/login?${new URLSearchParams({ error: "cred", email, ...(to !== "/dashboard" ? { next: to } : {}) })}`;
    let ok = false;
    try {
      await signIn("password", { email, password, redirect: false });
      ok = true;
    } catch (e) {
      if (!(e instanceof AuthError)) throw e;
    }
    redirect(ok ? to : fail);
  }

  async function register(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "").trim().toLowerCase();
    const name = String(formData.get("name") ?? "").trim();
    const password = String(formData.get("password") ?? "");
    const confirm = String(formData.get("confirm") ?? "");
    const to = safeNext(formData.get("next"));
    const err = (code: string) => redirect(`/login?${new URLSearchParams({ mode: "register", error: code, email, ...(to !== "/dashboard" ? { next: to } : {}) })}`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) err("invalid");
    if (password.length < PASSWORD_MIN) err("short");
    if (password !== confirm) err("mismatch");
    const [existing] = await db.select({ id: users.id, passwordHash: users.passwordHash }).from(users).where(eq(users.email, email)).limit(1);
    if (existing) err(existing.passwordHash ? "exists" : "linkonly");
    await db.insert(users).values({ email, name: name || null, passwordHash: await hashUserPassword(password) });
    await signIn("password", { email, password, redirect: false });
    redirect(to);
  }

  const err = sp.error ? t(ERRORS[sp.error] ?? ERRORS["1"], { n: PASSWORD_MIN }) : null;
  const input = "input";
  const title = t(sp.sent ? "邮件已发出" : mode === "register" ? "注册" : "登录");
  const submit = "btn-primary h-[52px] w-full text-[17px]";

  return (
    <main className="flex min-h-screen flex-col bg-paper lg:flex-row">
      <section className="hero-bg relative flex flex-col justify-between gap-10 rounded-b-[40px] px-6 pb-10 pt-6 lg:w-[52%] lg:rounded-b-none lg:rounded-r-[90px] lg:px-16 lg:py-12">
        <div className="flex items-center justify-between gap-4"><Link href="/" className="flex items-center gap-2" aria-label={t("WebDeck 首页")}><LogoMark /><Wordmark /></Link><LangSwitch /></div>
        <div className="flex flex-col gap-5">
          <h2 className="font-serif text-[40px] font-normal leading-[0.98] tracking-[-0.02em] text-ink lg:text-[68px]">{t("发出去的方案，")}<span className="text-rust">{t("终于有回音了。")}</span></h2>
          <p className="max-w-[460px] font-serif text-[19px] leading-[1.15] tracking-[-0.02em] text-body lg:text-[24px]">{t("客户一打开，你就知道他停在哪一页。")}</p>
        </div>
        <div className="float-card hidden w-[280px] rounded-[18px] bg-card p-4 lg:block">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold">{t("客户打开了方案 · 21:14")}</span>
            <span className="font-mono text-[10px] tracking-[0.1em] text-ash">WhatsApp</span>
          </div>
          <div className="mt-3 rounded-[11px] bg-sand px-3 py-2.5 text-[13px] leading-[1.4] text-ink">{t("Müller 正在看第 5 页：报价。")}</div>
          <p className="mt-2.5 text-[11px] text-stone">{t("在报价页停留了 2 分 40 秒。")}</p>
        </div>
      </section>

      <section className="flex flex-1 items-center justify-center px-6 py-12 lg:px-16">
        <div className="w-full max-w-[420px]">
          <p className="eyebrow">{t(sp.sent ? "WebDeck · 邮件链接" : mode === "register" ? "WebDeck · 新账号" : "WebDeck · 欢迎回来")}</p>
          <h1 className="h-serif mt-4 text-[44px] leading-none lg:text-[56px]">{title}</h1>
          {sp.sent ? (
            <p className="mt-5 text-[15px] leading-[1.55] text-body">{t("打开邮箱里的「登录 WebDeck」邮件，点击按钮即可进入。链接 24 小时内有效。")}{!process.env.RESEND_API_KEY && <span className="mt-2 block text-ash">{t("（开发模式：未配置 RESEND_API_KEY，登录链接已打印在服务器控制台）")}</span>}</p>
          ) : mode === "link" ? (
            <form action={sendLink} className="mt-8 space-y-6">
              <input type="hidden" name="next" value={next} />
              <Field label={t("工作邮箱")}>
                <input name="email" type="email" required autoFocus defaultValue={sp.email} placeholder="you@company.com" className={input} />
              </Field>
              {err && <p className="note-warn">{err}</p>}
              <button className={submit} type="submit">{t("发送登录链接")}</button>
              <p className="text-[14px] text-stone">{t("无需密码。第一次登录会自动创建账号。")}<Link href={back("password")} className="link ml-1">{t("改用密码登录")}</Link></p>
            </form>
          ) : mode === "register" ? (
            <form action={register} className="mt-8 space-y-6">
              <input type="hidden" name="next" value={next} />
              <Field label={t("工作邮箱")}>
                <input name="email" type="email" required autoFocus defaultValue={sp.email} autoComplete="email" placeholder="you@company.com" className={input} />
              </Field>
              <Field label={t("姓名（可选）")}>
                <input name="name" autoComplete="name" className={input} />
              </Field>
              <div className="grid gap-6 sm:grid-cols-2">
                <Field label={t("密码（至少 {n} 位）", { n: PASSWORD_MIN })}>
                  <input name="password" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className={input} />
                </Field>
                <Field label={t("确认密码")}>
                  <input name="confirm" type="password" required minLength={PASSWORD_MIN} autoComplete="new-password" className={input} />
                </Field>
              </div>
              {err && <p className="note-warn">{err}</p>}
              <button className={submit} type="submit">{t("注册并登录")}</button>
              <p className="text-[14px] text-stone">{t("已有账号？")}<Link href={back("password")} className="link">{t("去登录")}</Link></p>
            </form>
          ) : (
            <form action={passwordLogin} className="mt-8 space-y-6">
              <input type="hidden" name="next" value={next} />
              <Field label={t("工作邮箱")}>
                <input name="email" type="email" required autoFocus defaultValue={sp.email} autoComplete="email" placeholder="you@company.com" className={input} />
              </Field>
              <Field label={t("密码")}>
                <input name="password" type="password" required autoComplete="current-password" className={input} />
              </Field>
              {err && <p className="note-warn">{err}</p>}
              <button className={submit} type="submit">{t("登录")}</button>
              <p className="flex justify-between text-[14px]">
                <Link href={back("register")} className="link">{t("注册新账号")}</Link>
                <Link href={back("link")} className="link">{t("用邮件链接登录")}</Link>
              </p>
            </form>
          )}
        </div>
      </section>
    </main>
  );
}
