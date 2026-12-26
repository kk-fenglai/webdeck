import { getI18n } from "@/lib/i18n/server";
import { mailLinkPage } from "@/lib/mail-link-page";
import { escapeHtml } from "@/lib/markup";

export const CONFIRM_EMAIL_PATH = "/api/account/confirm-email";

export type ConfirmEmail = { state: "ok"; email: string; token: string } | { state: "changed" | "no-password" | "expired" | "taken" | "invalid" };

const STATUS = { ok: 200, changed: 200, "no-password": 409, expired: 410, taken: 409, invalid: 404 };


/** What the link in the mail to a new sign-in address opens, and what its button answers. It is often read where nobody is signed in. */
export async function confirmEmailPage(found: ConfirmEmail): Promise<Response> {
  const { lang, t } = await getI18n();
  const [title, lead] = {
    ok: [t("确认新的登录邮箱"), t("点「确认修改」后才会生效，以后就用这个邮箱登录 Allpage。如果不是你本人操作，关掉这个页面即可，什么都不会改变。")],
    changed: [t("登录邮箱已修改"), t("以后请用新邮箱登录 Allpage。")],
    "no-password": [t("这个确认链接已经失效"), t("登录邮箱没有改变。这个账号还没有密码，要先设置密码才能修改登录邮箱。请登录后到「个人账号」设置密码，再重新修改。")],
    expired: [t("确认链接已过期"), t("登录邮箱没有改变。要继续修改，请登录后到「个人账号」重新发起。")],
    taken: [t("这个邮箱已经被另一个账号使用"), t("登录邮箱没有改变。可以登录后到「个人账号」取消这次修改，再换一个邮箱。")],
    invalid: [t("这个确认链接已经失效"), t("这次修改可能已经取消，或者你后来又申请了一次。请登录后到「个人账号」查看现在的登录邮箱。")],
  }[found.state];
  const heading = found.state === "ok" ? escapeHtml(t("把登录邮箱改成 {email}")).replace("{email}", () => `<b>${escapeHtml(found.email)}</b>`) : undefined;
  const action = found.state === "ok"
    ? `<form method="post" action="${CONFIRM_EMAIL_PATH}"><input type="hidden" name="token" value="${escapeHtml(found.token)}"><button class="button" type="submit">${escapeHtml(t("确认修改"))}</button></form>`
    : `<a class="button" href="/settings/account">${escapeHtml(t("打开个人账号"))}</a>`;
  return mailLinkPage({ lang, title, heading, lead, action, status: STATUS[found.state] });
}
