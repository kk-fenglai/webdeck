// Minimal buyer-facing gate pages (password / email / expired / revoked), vault-styled, EN + 中文.
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

import type { DeckKind } from "@/lib/kinds";
import { gateToken } from "@/lib/crypto";

/** What the link opens, in English, in Chinese, and in Chinese with its measure word. */
const NOUN: Record<DeckKind, [string, string, string]> = {
  slides: ["deck", "幻灯片", "这份幻灯片"],
  page: ["page", "页面", "这个页面"],
};

// theme-lint:off — buyer-facing gate page
function shell(title: string, body: string, brand = "#1f3a2e") {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500&family=DM+Mono&family=Newsreader:opsz,wght@6..72,400&display=swap" rel="stylesheet">
<style>
html,body{margin:0;height:100%}body{display:grid;place-items:center;background:${brand};color:#fff;font-family:"Be Vietnam Pro","Noto Sans SC",system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden}
.fx{position:fixed;inset:-30%;filter:blur(70px);opacity:.6;background:radial-gradient(40% 50% at 30% 40%,#c9a961,transparent 70%),radial-gradient(35% 45% at 70% 60%,#9aa0e8,transparent 70%);pointer-events:none}
.card{position:relative;width:min(420px,calc(100vw - 32px));padding:36px 32px;border-radius:10px;background:rgba(0,0,0,.35);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);box-shadow:inset 0 .6px 2.5px -1px rgba(255,255,255,.2),0 20px 60px rgba(0,0,0,.3)}
h1{font-family:Newsreader,Georgia,serif;font-weight:400;font-size:32px;line-height:1.15;letter-spacing:-.02em;margin:0 0 8px}p{margin:0 0 20px;opacity:.8;font-size:15px;line-height:1.5}
label{display:block;font-family:"DM Mono",monospace;text-transform:uppercase;font-size:11px;letter-spacing:.04em;opacity:.7;margin-bottom:6px}
input{width:100%;box-sizing:border-box;background:transparent;border:0;border-bottom:1px solid rgba(255,255,255,.4);color:#fff;font:16px inherit;padding:8px 0;outline:none;margin-bottom:22px}input:focus{border-color:#fff}
button{all:unset;cursor:pointer;display:inline-flex;align-items:center;height:38px;padding:0 20px;border-radius:99px;background:#fff;color:#000;font-family:"DM Mono",monospace;text-transform:uppercase;font-size:13px}
.err{color:#ffd166;font-size:13px;margin:-10px 0 16px}.small{font-size:12px;opacity:.6;margin-top:24px}
// theme-lint:on
</style></head><body><div class="fx"></div><div class="card">${body}</div></body></html>`;
}

export function passwordGate(opts: { title: string; company: string; brand?: string; error?: boolean; kind?: DeckKind }) {
  const [en, zh] = NOUN[opts.kind ?? "slides"];
  return shell(opts.title, `
<p style="font-family:'DM Mono',monospace;text-transform:uppercase;font-size:11px;letter-spacing:.04em">${esc(opts.company)}</p>
<h1>${esc(opts.title)}</h1>
<p>This ${en} is password protected. 此${zh}需要密码查看。</p>
<form method="post"><input type="hidden" name="kind" value="password">
<label>Password · 密码</label><input type="password" name="password" autofocus required>
${opts.error ? '<div class="err">Wrong password · 密码不正确</div>' : ""}
<button type="submit">Open · 打开</button></form>`, opts.brand);
}

export function emailGate(opts: { title: string; company: string; brand?: string; error?: boolean; kind?: DeckKind }) {
  const [en] = NOUN[opts.kind ?? "slides"];
  return shell(opts.title, `
<p style="font-family:'DM Mono',monospace;text-transform:uppercase;font-size:11px;letter-spacing:.04em">${esc(opts.company)}</p>
<h1>${esc(opts.title)}</h1>
<p>Leave your work email to view this ${en}. 留下工作邮箱即可查看。</p>
<form method="post"><input type="hidden" name="kind" value="email">
<label>Email · 邮箱</label><input type="email" name="email" placeholder="you@company.com" autofocus required>
${opts.error ? '<div class="err">Please enter a valid email · 请输入有效邮箱</div>' : ""}
<button type="submit">Continue · 继续</button></form>
<p class="small">Your email is shared only with ${esc(opts.company)} so they can follow up. 仅用于 ${esc(opts.company)} 与您联系。</p>`, opts.brand);
}

/** Why a publication's link no longer serves anything, or null while it is live. */
export function closedReason(pub: { revokedAt: Date | null; expiresAt: Date | null }, now = new Date()): "revoked" | "expired" | null {
  if (pub.revokedAt) return "revoked";
  if (pub.expiresAt && pub.expiresAt < now) return "expired";
  return null;
}

export function unavailable(opts: { company: string; brand?: string; reason: "expired" | "revoked" | "missing"; kind?: DeckKind }) {
  const [en, zh, thisZh] = NOUN[opts.kind ?? "slides"];
  const msg = { expired: ["This link has expired.", "此链接已过期。"], revoked: [`This ${en} is no longer available.`, `此${zh}已被发布者撤回。`], missing: [`We couldn't find this ${en}.`, `找不到${thisZh}。`] }[opts.reason];
  return shell("WebDeck", `<p style="font-family:'DM Mono',monospace;text-transform:uppercase;font-size:11px;letter-spacing:.04em">${esc(opts.company)}</p><h1>${msg[0]}</h1><p>${msg[1]}</p><p class="small">Please ask the sender for a new link. 请向发送者索取新链接。</p>`, opts.brand);
}

/**
 * The first gate of a publication a reader has not passed, judged by the cookies the gate form sets (path /p/<slug>),
 * or, once through, the email they gave when the link asks for one.
 */
export async function readerGate(slug: string, pub: { passwordHash: string | null; requireEmail: boolean }, cookie: (name: string) => string | undefined):
  Promise<{ blocked: "password" | "email" } | { blocked: null; email: string | null }> {
  if (pub.passwordHash && cookie(`wd_g_${slug}`) !== (await gateToken(slug, pub.passwordHash))) return { blocked: "password" };
  if (!pub.requireEmail) return { blocked: null, email: null };
  const email = cookie(`wd_e_${slug}`);
  return email ? { blocked: null, email } : { blocked: "email" };
}
