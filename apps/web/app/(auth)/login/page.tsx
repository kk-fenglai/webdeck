import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { liveTokens } from "@/lib/api-auth";
import { tokenList } from "@/components/revoke-tokens";
import { currentUser } from "@/lib/tenant";
import { canMail } from "@/lib/email";
import { PASSWORD_MIN } from "@/lib/password";
import { LangSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n/server";
import { appUrl } from "@/lib/urls";
import { loginUrl, safeCallback, safeNext } from "@/lib/next-path";
import { boundTo, namesOf } from "@/lib/oauth/accounts";
import type { Refused } from "@/lib/oauth/callback";
import { ALL, offered, PROVIDERS } from "@/lib/oauth/providers";
import { ProviderButtons } from "@/components/provider-buttons";
import { RESET_MINUTES, resetFor } from "@/lib/password-reset";
import { ForgotForm, LinkForm, PasswordForm, RegisterForm, ResetForm } from "./forms";

export async function generateMetadata() { return { title: (await getI18n()).t("登录") }; }

type View = "password" | "register" | "link" | "forgot" | "reset" | "sent" | "resetSent";
type SP = { email?: string; callbackUrl?: string; sent?: string; error?: string; next?: string; mode?: string; pw?: string; token?: string; oauth?: string; by?: string; own?: string };

const HEADS: Record<View, [label: string, title: string]> = {
  password: ["", "登录 Allpage"],
  register: ["Allpage · 新账号", "注册"],
  link: ["Allpage · 欢迎回来", "登录"],
  forgot: ["Allpage · 找回密码", "重设密码"],
  reset: ["Allpage · 找回密码", "设置新密码"],
  sent: ["Allpage · 邮件链接", "邮件已发出"],
  resetSent: ["Allpage · 找回密码", "邮件已发出"],
};

/** Why Google or Microsoft did not let someone in. The other two reasons belong to the account page. */
const NOT_LET_IN: Record<Exclude<Refused, "taken" | "already"> | "unbind-unknown", string> = {
  down: "现在连不上 {who}。请稍后再试，也可以用邮箱登录。",
  cancelled: "你在 {who} 那边取消了，还没有登录。可以再试一次，也可以用邮箱登录。",
  failed: "用 {who} 登录没有完成。请再试一次，也可以用邮箱登录。",
  unknown: "和数据库的连接断了，用 {who} 登录没有收到结果。请再试一次，也可以用邮箱登录。",
  "unbind-unknown": "和数据库的连接断了，不能确定有没有解绑 {who}。请重新登录，再到「个人账号」看看它还在不在。",
  "no-email": "{who} 没有把你的邮箱告诉我们，所以不能用它建账号。请点「注册新账号」，用邮箱注册。",
  "other-way": "这个邮箱已经有 Allpage 账号，但这个 {who} 账号还不能打开它。请输入密码，点你以前用的那个按钮，或者点「发送邮件登录链接」。登录后可以到「个人账号」绑定 {who}。",
  ended: "{who} 没有绑定：这台设备的登录已经失效。请重新登录，再到「个人账号」绑定。",
};

/** Why someone who said that they already have an account is here (app/onboarding/actions). */
const OWN: Record<string, string> = {
  removed: "刚才用 {who} 新建的空账号已经删掉。请用以前的办法登录，再到「个人账号」绑定 {who}，以后就能直接用它登录。",
  left: "已经退出。请用以前的办法登录你原来的账号。",
  gone: "这个新账号已经在另一个页面里删掉了。请登录你原来的账号，或者重新注册。",
};

function viewOf({ sent, mode }: SP): View {
  if (sent) return sent === "reset" ? "resetSent" : "sent";
  return mode === "register" || mode === "link" || mode === "forgot" || mode === "reset" ? mode : "password";
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { t, fmtDate } = await getI18n();
  const next = sp.next != null ? safeNext(sp.next) : safeCallback(sp.callbackUrl, appUrl());
  const view = viewOf(sp);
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
  const by = ALL.find((p) => p === sp.by), why = Object.entries(NOT_LET_IN).find(([k]) => k === sp.oauth)?.[1];
  const own = Object.entries(OWN).find(([k]) => k === sp.own)?.[1], says = why && by ? why : own && (by || !own.includes("{who}")) ? own : null;
  const told = says ? t(says, { who: by ? PROVIDERS[by].name : "" }) : null;
  const providers = view === "password" || view === "register" || view === "link" ? offered(await headers()) : [];
  const bound = reset ? await boundTo(reset.id) : [];
  const [label, title] = HEADS[view];

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <div className="mb-10 flex items-center justify-between gap-4"><Link href="/" className="text-[17px] font-semibold" aria-label={t("Allpage 首页")}>Allpage</Link><LangSwitch /></div>
        <div>
          {view === "password" ? (
            <h1 className="text-center text-[26px] font-semibold">{t(title)}</h1>
          ) : (
            <>
              <p className="label">{t(label)}</p>
              <h1 className="mt-2 text-[24px] font-normal">{t(title)}</h1>
              <p className="mt-2 text-[14px] text-muted">{view === "forgot" ? t("填写登录邮箱，我们会发一个链接，点开就能设置新密码。")
                : view === "reset" ? t("为 {email} 设置新密码。保存后，其他设备都要重新登录，登录连接的 AI 应用也要重新连接。", { email: reset!.email })
                : view === "resetSent" ? t("打开邮箱里的「重设 Allpage 密码」邮件。如果这个邮箱有账号，里面有设置新密码的链接，{n} 分钟内有效，只能用一次。", { n: RESET_MINUTES })
                : t("发出去的方案，终于有回音了。客户一打开，你就知道他停在哪一页。")}</p>
              {providers.length > 0 && <ProviderButtons t={t} providers={providers} next={next} notice={told} />}
            </>
          )}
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
            <ResetForm next={next} passwordMin={PASSWORD_MIN} token={token} email={reset!.email} tokens={tokens} bound={namesOf(bound)} goes={reset!.revokesAnyway} />
          ) : (
            <>
              <PasswordForm key={sp.email} next={next} passwordMin={PASSWORD_MIN} email={sp.email} notice={changed ?? told ?? linkError} />
              {providers.length > 0 && <ProviderButtons t={t} providers={providers} next={next} notice={null} afterEmail />}
              <p className="mt-6 text-center text-[14px]"><Link href={loginUrl(next, { mode: "register" })} className="link">{t("注册新账号")}</Link></p>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
