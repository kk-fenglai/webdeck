import { getI18n } from "@/lib/i18n/server";
import { ownPage } from "@/lib/html-response";
import { escapeHtml } from "@/lib/markup";

export const CONFIRM_EMAIL_PATH = "/api/account/confirm-email";

export type ConfirmEmail = { state: "ok"; email: string; token: string } | { state: "changed" | "expired" | "taken" | "invalid" };

// The address of this page holds the token: it loads nothing, is kept nowhere, and says to no other page where people came from.
const HEADERS = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};
const STATUS = { ok: 200, changed: 200, expired: 410, taken: 409, invalid: 404 };

const STYLE = `*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:48px 24px;background:#ffffff;color:#0d0d0d;font:400 14px/1.55 "PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;overflow-wrap:anywhere}
main{width:100%;max-width:400px}
.brand{margin:0 0 40px;font-size:17px;font-weight:600}
h1{margin:0;font-size:24px;line-height:1.35;font-weight:400}
h1 b{font-weight:600}
.lead{margin:16px 0 32px;color:#5d5d5d}
.button{display:flex;align-items:center;justify-content:center;width:100%;height:52px;border:0;border-radius:26px;background:#0d0d0d;color:#ffffff;font:inherit;font-size:17px;font-weight:600;text-decoration:none;cursor:pointer}
.button:focus-visible{outline:2px solid #0d0d0d;outline-offset:3px}`;

/** What the link in the mail to a new sign-in address opens, and what its button answers. It is often read where nobody is signed in. */
export async function confirmEmailPage(found: ConfirmEmail): Promise<Response> {
  const { lang, t } = await getI18n();
  const [title, lead] = {
    ok: [t("确认新的登录邮箱"), t("点「确认修改」后才会生效，以后就用这个邮箱登录 Allpage。如果不是你本人操作，关掉这个页面即可，什么都不会改变。")],
    changed: [t("登录邮箱已修改"), t("以后请用新邮箱登录 Allpage。")],
    expired: [t("确认链接已过期"), t("登录邮箱没有改变。要继续修改，请登录后到「个人账号」重新发起。")],
    taken: [t("这个邮箱已经被另一个账号使用"), t("登录邮箱没有改变。可以登录后到「个人账号」取消这次修改，再换一个邮箱。")],
    invalid: [t("这个确认链接已经失效"), t("这次修改可能已经取消，或者你后来又申请了一次。请登录后到「个人账号」查看现在的登录邮箱。")],
  }[found.state];
  const heading = found.state === "ok" ? escapeHtml(t("把登录邮箱改成 {email}")).replace("{email}", () => `<b>${escapeHtml(found.email)}</b>`) : escapeHtml(title);
  const action = found.state === "ok"
    ? `<form method="post" action="${CONFIRM_EMAIL_PATH}"><input type="hidden" name="token" value="${escapeHtml(found.token)}"><button class="button" type="submit">${escapeHtml(t("确认修改"))}</button></form>`
    : `<a class="button" href="/settings/account">${escapeHtml(t("打开个人账号"))}</a>`;
  return ownPage(`<!DOCTYPE html><html lang="${lang === "en" ? "en" : "zh-CN"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Allpage</title><style>${STYLE}</style></head>
<body><main><p class="brand">Allpage</p><h1>${heading}</h1><p class="lead">${escapeHtml(lead)}</p>${action}</main></body></html>`, { status: STATUS[found.state], headers: HEADERS });
}
