import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/tenant";
import { canMail } from "@/lib/email";
import { PASSWORD_MIN } from "@/lib/password";
import { LangSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n/server";
import { safeNext } from "@/lib/next-path";
import { LinkForm, PasswordForm, RegisterForm } from "./forms";

export async function generateMetadata() { return { title: (await getI18n()).t("登录") }; }

type Mode = "password" | "register" | "link";
type SP = { sent?: string; error?: string; next?: string; mode?: string; pw?: string };

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t } = await getI18n();
  const next = safeNext(sp.next);
  if (await currentUser()) redirect(next);
  const mode: Mode = sp.mode === "register" || sp.mode === "link" ? sp.mode : "password";
  // Auth.js sends a failed email link back here; the forms answer their own errors.
  const linkError = sp.error ? t("登录链接无效或已过期，请重新发送。") : null;
  // setPassword changed the password and could not sign this device in again
  const changed = sp.pw === "changed" ? t("密码已经改好，但这台设备没能重新登录。请用新密码登录。") : null;
  const title = t(sp.sent ? "邮件已发出" : mode === "register" ? "注册" : "登录");

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <div className="mb-10 flex items-center justify-between gap-4"><Link href="/" className="text-[17px] font-semibold" aria-label={t("Allpage 首页")}>Allpage</Link><LangSwitch /></div>
        <div>
          <p className="label">{t(sp.sent ? "Allpage · 邮件链接" : mode === "register" ? "Allpage · 新账号" : "Allpage · 欢迎回来")}</p>
          <h1 className="mt-2 text-[24px] font-normal">{title}</h1>
          <p className="mt-2 text-[14px] text-muted">{t("发出去的方案，")}{t("终于有回音了。")}{t("客户一打开，你就知道他停在哪一页。")}</p>
          {sp.sent ? (
            <p className="mt-5 text-[14px] leading-[1.55] text-muted">{t("打开邮箱里的「登录 Allpage」邮件，点击按钮即可进入。链接 24 小时内有效。")}{!canMail() && !process.env.VERCEL && <span className="mt-2 block text-muted">{t("（开发模式：未配置 RESEND_API_KEY，登录链接已打印在服务器控制台）")}</span>}</p>
          ) : mode === "link" ? (
            <LinkForm next={next} notice={linkError} />
          ) : mode === "register" ? (
            <RegisterForm next={next} passwordMin={PASSWORD_MIN} />
          ) : (
            <PasswordForm next={next} passwordMin={PASSWORD_MIN} notice={changed ?? linkError} />
          )}
        </div>
      </div>
    </main>
  );
}
