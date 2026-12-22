import { esc } from "@webdeck/deck";
import { LANGS } from "@/lib/templates";

const base = (l: string) => l.toLowerCase().split("-")[0];

/** Picks the language to serve from what's published. */
export function pickLang(available: string[], param: string | null, cookie: string | undefined, acceptLanguage: string | null) {
  if (param && available.includes(param)) return param;
  if (cookie && available.includes(cookie)) return cookie;
  if (acceptLanguage) {
    const prefs = acceptLanguage.split(",").map((p) => p.split(";")[0].trim()).filter(Boolean);
    for (const p of prefs) {
      const exact = available.find((a) => a.toLowerCase() === p.toLowerCase()); if (exact) return exact;
      const loose = available.find((a) => base(a) === base(p)); if (loose) return loose;
    }
  }
  return available[0];
}

export const langLabel = (code: string) => LANGS.find((l) => l.code === code)?.label ?? code.toUpperCase();
const SHORT: Record<string, string> = { en: "EN", de: "DE", fr: "FR", es: "ES", ar: "AR", ru: "RU", ja: "JA", pt: "PT", "zh-CN": "中文" };

/** Glass pill in the top-right corner of the reader (same mechanism as the design-vault template). */
export function langSwitcher(available: string[], current: string, path: string) {
  // theme-lint:off — language pill inside published decks
  const btn = (l: string) => `<a href="${path}?lang=${encodeURIComponent(l)}" data-lang="${esc(l)}" aria-pressed="${l === current}" title="${langLabel(l)}">${SHORT[l] ?? l.toUpperCase()}</a>`;
  return `<style>#wd-lang{position:fixed;top:12px;inset-inline-end:12px;z-index:9998;display:flex;gap:2px;padding:4px;border-radius:99px;background:rgba(0,0,0,.35);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:inset 0 .6px 2.5px -1.25px rgba(255,255,255,.18),0 .6px 1.6px -1px rgba(0,0,0,.18)}#wd-lang a{border-radius:99px;padding:4px 9px;font:12px/18px "DM Mono","Noto Sans SC",ui-monospace,monospace;text-transform:uppercase;color:rgba(255,255,255,.65);text-decoration:none}#wd-lang a[aria-pressed="true"]{background:rgba(255,255,255,.22);color:#fff}@media print{#wd-lang{display:none}}</style><nav id="wd-lang" aria-label="Language">${available.map(btn).join("")}</nav>`;
  // theme-lint:on
}
