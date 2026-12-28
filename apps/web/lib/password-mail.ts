import { headers } from "next/headers";
import { canMail, sendEmail } from "@/lib/email";
import { logFailure, logMail } from "@/lib/errors";
import { getI18n } from "@/lib/i18n/server";
import { mailHtml, mailLink } from "@/lib/markup";
import { loginUrl } from "@/lib/next-path";
import { newReset, RESET_MINUTES } from "@/lib/password-reset";
import { countResetMail } from "@/lib/password-tries";
import { appUrl } from "@/lib/urls";

export type LinkMail = "sent" | "not sent" | "unsure" | { wait: number };

/**
 * Mails a link that sets a new password. An address without an account gets a mail too, which says so: whether a mail went out
 * can then be told truthfully, and tells nobody which addresses have accounts. `asker` is "account" for the account page, where
 * someone signed in asks for a first password.
 */
export async function mailPasswordLink(email: string, next: string, asker: "anyone" | "account" = "anyone"): Promise<LinkMail> {
  if (!canMail() && process.env.VERCEL) {
    logFailure("mail is not configured: RESEND_API_KEY is not set");
    return "not sent";
  }
  return send(email, next, asker).catch((e) => { logFailure("password reset", e); return "not sent"; });
}

async function send(email: string, next: string, asker: "anyone" | "account"): Promise<LinkMail> {
  const { t } = await getI18n();
  const wait = await countResetMail(email, await headers());
  if (wait) return { wait };
  const token = await newReset(email);
  const link = appUrl(loginUrl(next, token ? { mode: "reset", token } : { mode: "register" }) as `/${string}`);
  const [title, button, note] = token
    ? [t("点击下面的按钮设置新密码"), t("设置新密码"), asker === "account"
      ? t("链接 {n} 分钟内有效，只能用一次。这封邮件是从已登录你账号的设备上申请的。如果不是你本人操作，说明有人登录了你的账号：用上面的按钮设置密码，其他设备就会全部退出。", { n: RESET_MINUTES })
      : t("链接 {n} 分钟内有效，只能用一次。如果不是你本人操作，忽略这封邮件即可，密码不会改变。", { n: RESET_MINUTES })]
    : [t("这个邮箱还没有 Allpage 账号"), t("注册新账号"), t("有人为这个邮箱申请了重设密码。你可能是用别的邮箱注册的。如果不是你本人操作，忽略这封邮件即可。")];
  const failed = (end: "not sent" | "unsure") => (why: string) => { logMail("password reset mail", why); return end; };
  return sendEmail<LinkMail>({
    to: email,
    subject: t(asker === "account" ? "设置 Allpage 密码" : "重设 Allpage 密码"),
    // theme-lint:off — email HTML, not workspace UI
    html: mailHtml`<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px">
      <p style="font-size:14px;color:#555">Allpage</p>
      <h2 style="font-weight:500">${title}</h2>
      <p>${mailLink(link, "display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:99px;text-decoration:none", button)}</p>
      <p style="font-size:13px;color:#777">${note}</p>
    </div>`,
    // theme-lint:on
    text: `${title}\n${link}\n${note}`,
  }, { sent: () => "sent", notSent: failed("not sent"), unsure: failed("unsure") });
}
