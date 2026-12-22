import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/tenant";
import { PASSWORD_MIN } from "@/lib/password";
import { Field } from "@/components/ui";
import { LangSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n/server";
import { loginUrl, safeNext } from "@/lib/next-path";
import { sendLink } from "./actions";
import { PasswordForm, RegisterForm } from "./forms";

export async function generateMetadata() { return { title: (await getI18n()).t("登录") }; }

type Mode = "password" | "register" | "link";
type SP = { sent?: string; error?: string; next?: string; mode?: string };

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t } = await getI18n();
  const next = safeNext(sp.next);
  if (await currentUser()) redirect(next);
  const mode: Mode = sp.mode === "register" || sp.mode === "link" ? sp.mode : "password";
  // Auth.js sends a failed email link back here; the forms answer their own errors.
  const linkError = sp.error ? t("登录链接无效或已过期，请重新发送。") : null;
  const title = t(sp.sent ? "邮件已发出" : mode === "register" ? "注册" : "登录");

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <div className="mb-10 flex items-center justify-between gap-4"><Link href="/" className="text-[17px] font-semibold" aria-label={t("WebDeck 首页")}>WebDeck</Link><LangSwitch /></div>
        <div>
          <p className="label">{t(sp.sent ? "WebDeck · 邮件链接" : mode === "register" ? "WebDeck · 新账号" : "WebDeck · 欢迎回来")}</p>
          <h1 className="mt-2 text-[24px] font-normal">{title}</h1>
          <p className="mt-2 text-[14px] text-muted">{t("发出去的方案，")}{t("终于有回音了。")}{t("客户一打开，你就知道他停在哪一页。")}</p>
          {sp.sent ? (
            <p className="mt-5 text-[14px] leading-[1.55] text-muted">{t("打开邮箱里的「登录 WebDeck」邮件，点击按钮即可进入。链接 24 小时内有效。")}{!process.env.RESEND_API_KEY && <span className="mt-2 block text-muted">{t("（开发模式：未配置 RESEND_API_KEY，登录链接已打印在服务器控制台）")}</span>}</p>
          ) : mode === "link" ? (
            <form action={sendLink} className="mt-8 space-y-6">
              <input type="hidden" name="next" value={next} />
              <Field label={t("工作邮箱")}>
                <input name="email" type="email" required autoFocus placeholder="you@company.com" className="input" />
              </Field>
              {linkError && <p className="note-warn">{linkError}</p>}
              <button className="btn-primary h-[52px] w-full text-[17px]" type="submit">{t("发送登录链接")}</button>
              <p className="text-[14px] text-muted">{t("无需密码。第一次登录会自动创建账号。")}<Link href={loginUrl(next)} className="link ml-1">{t("改用密码登录")}</Link></p>
            </form>
          ) : mode === "register" ? (
            <RegisterForm next={next} passwordMin={PASSWORD_MIN} />
          ) : (
            <PasswordForm next={next} passwordMin={PASSWORD_MIN} notice={linkError} />
          )}
        </div>
      </div>
    </main>
  );
}
