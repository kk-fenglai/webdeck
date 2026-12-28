import Link from "next/link";
import { redirect } from "next/navigation";
import { liveTokens } from "@/lib/api-auth";
import { tokenList } from "@/components/revoke-tokens";
import { currentUser } from "@/lib/tenant";
import { canMail } from "@/lib/email";
import { PASSWORD_MIN } from "@/lib/password";
import { LangSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n/server";
import { loginUrl, safeNext } from "@/lib/next-path";
import { RESET_MINUTES, resetFor } from "@/lib/password-reset";
import { ForgotForm, LinkForm, PasswordForm, RegisterForm, ResetForm } from "./forms";

export async function generateMetadata() { return { title: (await getI18n()).t("登录") }; }

type View = "password" | "register" | "link" | "forgot" | "reset" | "sent" | "resetSent";
type SP = { sent?: string; error?: string; next?: string; mode?: string; pw?: string; token?: string };

const HEADS: Record<View, [label: string, title: string]> = {
  password: ["Allpage · 欢迎回来", "登录"],
  register: ["Allpage · 新账号", "注册"],
  link: ["Allpage · 欢迎回来", "登录"],
  forgot: ["Allpage · 找回密码", "重设密码"],
  reset: ["Allpage · 找回密码", "设置新密码"],
  sent: ["Allpage · 邮件链接", "邮件已发出"],
  resetSent: ["Allpage · 找回密码", "邮件已发出"],
};

function viewOf({ sent, mode }: SP): View {
  if (sent) return sent === "reset" ? "resetSent" : "sent";
  return mode === "register" || mode === "link" || mode === "forgot" || mode === "reset" ? mode : "password";
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t, fmtDate } = await getI18n();
  const next = safeNext(sp.next), view = viewOf(sp);
  // someone signed in by an email link may still not know their password
  if (view !== "forgot" && view !== "reset" && view !== "resetSent" && await currentUser()) redirect(next);
  const token = sp.token ?? "", reset = view === "reset" ? await resetFor(token) : null;
  if (view === "reset" && !reset) redirect(loginUrl(next, { mode: "forgot", error: "1" }));
  const tokens = reset && !reset.revokesAnyway ? tokenList(await liveTokens(reset.id), t, fmtDate) : [];
  // Auth.js sends a failed email link back here; the forms answer their own errors.
  const linkError = !sp.error ? null : t(view === "forgot" ? "重设链接无效、已过期或已经用过。请重新发送。" : "登录链接无效或已过期，请重新发送。");
  // what became of a password that was set, when this device could not be signed in with it (signInAnew)
  const changed = sp.pw === "changed" ? t("密码已经改好，但这台设备没能重新登录。请用新密码登录。")
    : sp.pw === "unknown" ? t("和数据库的连接断了，不能确定新密码有没有保存。请用新密码登录试一下；提示密码不正确，就是没有保存，请再设一次。") : null;
  const [label, title] = HEADS[view];

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <div className="mb-10 flex items-center justify-between gap-4"><Link href="/" className="text-[17px] font-semibold" aria-label={t("Allpage 首页")}>Allpage</Link><LangSwitch /></div>
        <div>
          <p className="label">{t(label)}</p>
          <h1 className="mt-2 text-[24px] font-normal">{t(title)}</h1>
          <p className="mt-2 text-[14px] text-muted">{view === "forgot" ? t("填写登录邮箱，我们会发一个链接，点开就能设置新密码。")
            : view === "reset" ? t("为 {email} 设置新密码。保存后，其他设备都要重新登录，登录连接的 AI 应用也要重新连接。", { email: reset!.email })
            : view === "resetSent" ? t("打开邮箱里的「重设 Allpage 密码」邮件。如果这个邮箱有账号，里面有设置新密码的链接，{n} 分钟内有效，只能用一次。", { n: RESET_MINUTES })
            : t("发出去的方案，终于有回音了。客户一打开，你就知道他停在哪一页。")}</p>
          {view === "sent" ? (
            <p className="mt-5 text-[14px] leading-[1.55] text-muted">{t("打开邮箱里的「登录 Allpage」邮件，点击按钮即可进入。链接 24 小时内有效。")}{!canMail() && !process.env.VERCEL && <span className="mt-2 block text-muted">{t("（开发模式：未配置 RESEND_API_KEY，登录链接已打印在服务器控制台）")}</span>}</p>
          ) : view === "resetSent" ? (
            <p className="mt-5 text-[14px] leading-[1.55] text-muted">{t("没有收到？先看看垃圾邮件，再")}<Link href={loginUrl(next, { mode: "forgot" })} className="link">{t("重新发送")}</Link>{t("。")}</p>
          ) : view === "link" ? (
            <LinkForm next={next} notice={linkError} />
          ) : view === "register" ? (
            <RegisterForm next={next} passwordMin={PASSWORD_MIN} />
          ) : view === "forgot" ? (
            <ForgotForm next={next} notice={linkError} />
          ) : view === "reset" ? (
            <ResetForm next={next} passwordMin={PASSWORD_MIN} token={token} email={reset!.email} tokens={tokens} />
          ) : (
            <PasswordForm next={next} passwordMin={PASSWORD_MIN} notice={changed ?? linkError} />
          )}
        </div>
      </div>
    </main>
  );
}
