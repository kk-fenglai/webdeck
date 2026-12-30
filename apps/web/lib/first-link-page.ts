import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { boundAt, canBeUsed, needsNewPassword, type SignInLink } from "@/lib/first-link";
import { getI18n } from "@/lib/i18n/server";
import { mailLinkPage } from "@/lib/mail-link-page";
import { escapeHtml } from "@/lib/markup";
import { loginUrl, safeNext } from "@/lib/next-path";
import { namesOf } from "@/lib/oauth/accounts";
import { offered } from "@/lib/oauth/providers";
import { PASSWORD_MIN } from "@/lib/password";

export const FIRST_LINK_PATH = "/api/account/first-link";

/** Takes the page's place for such a link; null leaves the request to Auth.js. Changes nothing: mail scanners open links too. */
export async function firstLinkPage(req: NextRequest): Promise<Response | null> {
  const { pathname, searchParams: q } = req.nextUrl;
  if (!pathname.endsWith("/callback/resend")) return null;
  const link = { email: q.get("email") ?? "", token: q.get("token") ?? "" };
  if (!(await needsNewPassword(link.email)) || !(await canBeUsed(link))) return null;
  const to = URL.parse(q.get("callbackUrl") ?? "", req.url);
  return newPasswordPage(link, safeNext(to && to.pathname + to.search + to.hash));
}

export async function newPasswordPage(link: SignInLink, next: string, error?: string): Promise<Response> {
  const { lang, t } = await getI18n(), n = PASSWORD_MIN, bound = await boundAt(link.email), who = namesOf(bound), here = offered(await headers());
  const hidden = Object.entries({ ...link, next }).map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`).join("");
  const field = (name: string, label: string, more = "") => `<label>${escapeHtml(label)}<input type="password" name="${name}" required minlength="${n}" autocomplete="new-password"${more}></label>`;
  return mailLinkPage({
    lang, title: t("设新密码"), status: error ? 400 : 200,
    lead: who ? t("这不代表账号被盗。这是第一次用这个邮箱的登录链接进入这个账号。我们不能确定以前的登录方式是你设的，请设一个新密码。保存后，以前的密码作废，{who} 登录会解绑，别的设备都要重新登录，访问令牌会撤销，登录连接的 AI 应用要重新连接。{who} 可以到「个人账号」重新绑定。", { who })
      : t("这不代表账号被盗。这是第一次用这个邮箱的登录链接进入这个账号。我们不能确定以前的密码是你设的，请设一个新密码。保存后，以前的密码作废，别的设备都要重新登录，访问令牌也会撤销。"),
    action: `<form method="post" action="${FIRST_LINK_PATH}">${hidden}${field("password", t("新密码（至少 {n} 位）", { n }), " autofocus")}${field("confirm", t("确认新密码"))}${error ? `<p class="error" role="alert">${escapeHtml(t(error, { n }))}</p>` : ""}<button class="button" type="submit">${escapeHtml(t("保存并继续"))}</button></form><p class="back"><a href="${escapeHtml(loginUrl(next))}">${escapeHtml(t(bound.some((by) => here.includes(by)) ? "什么都不改，回登录页用以前的按钮登录" : "什么都不改，回登录页"))}</a></p>`,
  });
}
