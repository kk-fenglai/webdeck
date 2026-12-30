// The pages that a link in a mail opens, for whoever holds the mail: often where nobody is signed in.
import { ownPage } from "@/lib/html-response";
import type { Lang } from "@/lib/i18n/core";
import { escapeHtml } from "@/lib/markup";

// The address of such a page holds the token: it loads nothing, is kept nowhere, and says to no other page where people came from.
const HEADERS = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};
const STYLE = `*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:48px 24px;background:#ffffff;color:#0d0d0d;font:400 14px/1.55 "PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;overflow-wrap:anywhere}
main{width:100%;max-width:400px}
.brand{margin:0 0 40px;font-size:17px;font-weight:600}
h1{margin:0;font-size:24px;line-height:1.35;font-weight:400}
h1 b{font-weight:600}
.lead{margin:16px 0 32px;color:#5d5d5d}
.button{display:flex;align-items:center;justify-content:center;width:100%;height:52px;border:0;border-radius:26px;background:#0d0d0d;color:#ffffff;font:inherit;font-size:17px;font-weight:600;text-decoration:none;cursor:pointer}
.button:focus-visible{outline:2px solid #0d0d0d;outline-offset:3px}
label{display:block;margin:0 0 24px;color:#5d5d5d}
input{display:block;width:100%;height:52px;margin-top:8px;padding:0 20px;border:1px solid #d9d9d9;border-radius:26px;background:#ffffff;color:#0d0d0d;font:inherit;font-size:17px}
input:focus-visible{outline:2px solid #0d0d0d;outline-offset:1px}
.back{margin:24px 0 0;text-align:center}
.back a{color:#0d0d0d;text-underline-offset:2px}
.error{margin:0 0 24px;padding:12px 16px;border-radius:16px;background:#f3f3f3;font-weight:600}`;

/** `heading` and `action` are HTML, the rest is text. */
export function mailLinkPage(p: { lang: Lang; title: string; heading?: string; lead: string; action: string; status: number }): Response {
  return ownPage(`<!DOCTYPE html><html lang="${p.lang === "en" ? "en" : "zh-CN"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(p.title)} · Allpage</title><style>${STYLE}</style></head>
<body><main><p class="brand">Allpage</p><h1>${p.heading ?? escapeHtml(p.title)}</h1><p class="lead">${escapeHtml(p.lead)}</p>${p.action}</main></body></html>`, { status: p.status, headers: HEADERS });
}
