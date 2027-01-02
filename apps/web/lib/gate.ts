// Buyer-facing gate pages (password / email / expired / revoked): a plain cover in the publisher's brand colour,
// Chinese first with English beneath. `company` is null for a space nobody has named (senderOf).
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

import type { DeckKind } from "@/lib/kinds";
import { gateToken } from "@/lib/crypto";
import { tooManyTries } from "@/lib/too-many-tries";

/** What the link opens, in English, in Chinese, and in Chinese with its measure word. */
const NOUN: Record<DeckKind, [string, string, string]> = {
  slides: ["deck", "幻灯片", "这份幻灯片"],
  page: ["page", "页面", "这个页面"],
};

type Rgb = [number, number, number];
// theme-lint:off — buyer-facing gate page, coloured by the publisher's brand
const DEFAULT_BRAND = "#1f3a2e";
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0]; // pure black: with white, the better of the two always clears 4.5:1
// theme-lint:on

function parseHex(s: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}
const hex = (c: Rgb) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const mix = (a: Rgb, b: Rgb, t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t)) as Rgb;
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** Ink faded toward the background as far as `max`, but never below `min` contrast against it. */
function fade(ink: Rgb, bg: Rgb, max: number, min: number) {
  for (let t = max; t > 0; t -= 0.02) if (contrast(mix(ink, bg, t), bg) >= min) return mix(ink, bg, t);
  return ink;
}

/** The page colours for a brand: whichever of near-black or white reads better on it, and quieter steps of that ink. */
export function gatePalette(brand?: string) {
  const bg = parseHex(brand ?? "") ?? parseHex(DEFAULT_BRAND)!;
  const ink = contrast(WHITE, bg) >= contrast(BLACK, bg) ? WHITE : BLACK;
  return { bg: hex(bg), ink: hex(ink), muted: hex(fade(ink, bg, 0.32, 4.5)), line: hex(fade(ink, bg, 0.5, 3)) };
}

export type GateLang = "zh" | "en" | "both";

/** Picks the gate page language from the browser's Accept-Language header; falls back to both when absent or unrecognized. */
export function gateLang(acceptLanguage?: string | null): GateLang {
  if (!acceptLanguage) return "both";
  const prefs = acceptLanguage
    .split(",")
    .map((part, idx) => {
      const [rawTag, ...params] = part.trim().split(";");
      const tag = rawTag.trim().toLowerCase();
      let q = 1;
      for (const p of params) {
        const m = /^q\s*=\s*([0-9.]+)$/i.exec(p.trim());
        if (m) q = Number(m[1]);
      }
      return { tag, q: Number.isFinite(q) ? q : 0, idx };
    })
    .filter((p) => p.tag && p.q > 0)
    .sort((a, b) => b.q - a.q || a.idx - b.idx);
  for (const { tag } of prefs) {
    const base = tag.split("-")[0];
    if (base === "zh") return "zh";
    if (base === "en") return "en";
  }
  return "both";
}

/** One language when the browser stated zh or en; otherwise Chinese with English beneath it. */
const bi = (zh: string, en: string, lang: GateLang = "both") =>
  lang === "en" ? en : lang === "zh" ? zh : `${zh}<span class="en" lang="en">${en}</span>`;

function shell(title: string, company: string | null, body: string, brand?: string, lang: GateLang = "both") {
  const c = gatePalette(brand);
  return `<!DOCTYPE html><html lang="${lang === "en" ? "en" : "zh-CN"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="${c.bg}"><title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600&family=Noto+Sans+SC:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--bg:${c.bg};--ink:${c.ink};--muted:${c.muted};--line:${c.line}}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font:400 16px/1.6 "Be Vietnam Pro","Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}
.wrap{width:100%;max-width:528px;margin:0 auto;padding:0 24px}
header{padding-top:32px}
.org{margin:0;padding-bottom:14px;border-bottom:1px solid var(--line);font-size:14px;font-weight:500;letter-spacing:.01em}
main{flex:1;display:flex;align-items:center;padding:56px 0 72px}
main>.wrap>:last-child{margin-bottom:0}
h1{margin:0 0 16px;font-size:30px;line-height:1.3;font-weight:600;letter-spacing:-.01em}
h1 .en{display:block;margin-top:6px;font-size:16px;line-height:1.5;font-weight:400;letter-spacing:0;color:var(--muted)}
.lead{margin:0 0 36px;font-size:16px}
.lead .en,.note .en{display:block;font-size:14px;color:var(--muted)}
form{margin:0 0 32px}
label{display:block;margin-bottom:8px;font-size:15px;font-weight:500}
label .en,button .en,.err .en{margin-left:8px;font-size:13px;font-weight:400}
label .en{color:var(--muted)}
input{display:block;width:100%;height:48px;margin:0 0 20px;padding:0 14px;border:1px solid var(--line);border-radius:6px;background:transparent;color:var(--ink);font:inherit;font-size:16px;transition:border-color .15s,box-shadow .15s}
input::placeholder{color:var(--muted);opacity:1}
input:hover{border-color:var(--ink)}
input:focus{outline:none;border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
input[aria-invalid=true]{border-color:var(--ink);border-width:2px;padding:0 13px}
.err{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 2px;margin:-8px 0 20px;font-size:14px;font-weight:500}
.err::before{content:"!";flex:none;align-self:center;display:inline-grid;place-items:center;width:18px;height:18px;margin-right:8px;border-radius:50%;background:var(--ink);color:var(--bg);font-size:12px;font-weight:600;line-height:1}
.err.long{display:grid;grid-template-columns:auto 1fr}.err.long::before{align-self:start;margin-top:2px}.err.long .en{grid-column:2;margin:0}
button{display:inline-flex;align-items:baseline;justify-content:center;min-width:132px;height:48px;padding:13px 24px 0;border:0;border-radius:6px;background:var(--ink);color:var(--bg);font:inherit;font-size:15px;font-weight:600;line-height:1.4;cursor:pointer;transition:box-shadow .15s}
button .en{font-weight:400}
button:hover{box-shadow:0 0 0 3px var(--line)}
button:focus-visible{outline:2px solid var(--ink);outline-offset:3px}
.note{margin:0;padding-top:20px;border-top:1px solid var(--line);font-size:14px;line-height:1.6}
.note .en{font-size:13px}
@media (min-width:768px){header{padding-top:48px}h1{font-size:36px}h1 .en{font-size:17px}main{padding-bottom:96px}}
@media (forced-colors:active){input:focus{outline:2px solid Highlight;outline-offset:2px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style></head><body>
<header><div class="wrap"><p class="org">${esc(company ?? "Allpage")}</p></div></header>
<main><div class="wrap">${body}</div></main>
</body></html>`;
}

/** Leaves the title out: it may name the customer, and whoever has the link sees this page. */
export function passwordGate(opts: { company: string | null; brand?: string; error?: boolean; wait?: number | null; kind?: DeckKind; acceptLanguage?: string | null }) {
  const [en, zh] = NOUN[opts.kind ?? "slides"];
  const lang = gateLang(opts.acceptLanguage);
  const says = opts.wait ? bi(tooManyTries("zh", opts.wait, "ask"), tooManyTries("en", opts.wait, "ask"), lang) : opts.error ? bi("密码不正确", "Wrong password", lang) : null;
  const err = says ? ' aria-invalid="true" aria-describedby="gate-err"' : "";
  const headingZh = `受密码保护的${zh}`, headingEn = `Password-protected ${en}`;
  return shell(lang === "en" ? headingEn : headingZh, opts.company, `
<h1>${bi(headingZh, headingEn, lang)}</h1>
<p class="lead">${bi("请输入发送者给你的密码。", "Enter the password the sender gave you.", lang)}</p>
<form method="post"><input type="hidden" name="kind" value="password">
<label for="gate-pw">${bi("密码", "Password", lang)}</label><input id="gate-pw" type="password" name="password" autocomplete="current-password" autofocus required${err}>
${says ? `<p class="err${opts.wait ? " long" : ""}" id="gate-err" role="alert">${says}</p>` : ""}
<button type="submit">${bi("打开", "Open", lang)}</button></form>`, opts.brand, lang);
}

export function emailGate(opts: { title: string; company: string | null; brand?: string; error?: boolean; kind?: DeckKind; acceptLanguage?: string | null }) {
  const [en, zh] = NOUN[opts.kind ?? "slides"];
  const lang = gateLang(opts.acceptLanguage);
  const err = opts.error ? ' aria-invalid="true" aria-describedby="gate-err"' : "";
  return shell(opts.title, opts.company, `
<h1>${esc(opts.title)}</h1>
<p class="lead">${bi(`留下工作邮箱即可查看此${zh}。`, `Leave your work email to view this ${en}.`, lang)}</p>
<form method="post"><input type="hidden" name="kind" value="email">
<label for="gate-em">${bi("工作邮箱", "Work email", lang)}</label><input id="gate-em" type="email" name="email" placeholder="you@company.com" autocomplete="email" autofocus required${err}>
${opts.error ? `<p class="err" id="gate-err" role="alert">${bi("请输入有效邮箱", "Please enter a valid email", lang)}</p>` : ""}
<button type="submit">${bi("继续", "Continue", lang)}</button></form>
<p class="note">${opts.company
    ? bi(`邮箱仅提供给 ${esc(opts.company)}，用于与您联系。`, `Your email is shared only with ${esc(opts.company)} so they can follow up.`, lang)
    : bi("邮箱只给发这份内容的人和他的团队，用于与您联系。", "Your email is shared only with the person who sent this page and their team, so they can follow up.", lang)}</p>`, opts.brand, lang);
}

/** Why a publication's link no longer serves anything, or null while it is live. */
export function closedReason(pub: { revokedAt: Date | null; expiresAt: Date | null }, now = new Date()): "revoked" | "expired" | null {
  if (pub.revokedAt) return "revoked";
  if (pub.expiresAt && pub.expiresAt < now) return "expired";
  return null;
}

export function unavailable(opts: { company: string | null; brand?: string; reason: "expired" | "revoked" | "missing"; kind?: DeckKind; acceptLanguage?: string | null }) {
  const [en, zh, thisZh] = NOUN[opts.kind ?? "slides"];
  const lang = gateLang(opts.acceptLanguage);
  const [msgZh, msgEn] = { expired: ["此链接已过期", "This link has expired"], revoked: [`此${zh}已被发布者撤回`, `This ${en} is no longer available`], missing: [`找不到${thisZh}`, `We couldn't find this ${en}`] }[opts.reason];
  return shell(lang === "en" ? msgEn : msgZh, opts.company, `
<h1>${bi(msgZh, msgEn, lang)}</h1>
<p class="lead">${bi("请向发送者索取新链接。", "Please ask the sender for a new link.", lang)}</p>`, opts.brand, lang);
}

/** Whether the email gate takes this. Nobody checks that the address is the reader's own. */
export const isEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

/**
 * The first gate of a publication a reader has not passed, judged by the cookies the gate form sets (path /p/<slug>),
 * or, once through, the email they gave when the link asks for one.
 */
export async function readerGate(slug: string, pub: { passwordHash: string | null; requireEmail: boolean }, cookie: (name: string) => string | undefined):
  Promise<{ blocked: "password" | "email" } | { blocked: null; email: string | null }> {
  if (pub.passwordHash && cookie(`wd_g_${slug}`) !== (await gateToken(slug, pub.passwordHash))) return { blocked: "password" };
  if (!pub.requireEmail) return { blocked: null, email: null };
  const email = cookie(`wd_e_${slug}`);
  return email && isEmail(email) ? { blocked: null, email } : { blocked: "email" };
}
