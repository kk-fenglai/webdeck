// Site-wide UI language. Source strings are Chinese; English is the default rendering.
// Shared by server and client components (no server-only imports here).
import { DICT } from "./dict";

export type Lang = "en" | "zh";
export const DEFAULT_LANG: Lang = "en";
export const LANG_COOKIE = "lang";
export const parseLang = (v: string | null | undefined): Lang => (v === "zh" ? "zh" : v === "en" ? "en" : DEFAULT_LANG);

export type Vars = Record<string, string | number>;
export type T = (s: string, vars?: Vars) => string;

const fill = (s: string, vars?: Vars) =>
  vars
    ? s.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (m, k, one, many) => {
        if (!(k in vars)) return m;
        if (one !== undefined) return Number(vars[k]) === 1 ? one : many;
        return String(vars[k]);
      })
    : s;

/** Keys may carry a context suffix ("价格@nav") when one Chinese word needs different English; Chinese drops it. */
export function translate(lang: Lang, s: string, vars?: Vars) {
  const base = s.replace(/@\w+$/, "");
  return fill(lang === "en" ? DICT[s] ?? DICT[base] ?? base : base, vars);
}
export const makeT = (lang: Lang): T => (s, vars) => translate(lang, s, vars);

/** Device strings are stored in Chinese by lib/ua.ts ("手机 · iOS 微信"); translate their tokens. */
const DEVICE_EN: Record<string, string> = { 手机: "Phone", 平板: "Tablet", 电脑: "Desktop", 微信: "WeChat", 其他: "Other", 浏览器: "Browser", 未知: "Unknown" };
export const deviceLabel = (lang: Lang, d?: string | null) => {
  const s = d || "未知";
  return lang === "en" ? s.replace(/手机|平板|电脑|微信|其他|浏览器|未知/g, (m) => DEVICE_EN[m]) : s;
};

const COUNTRY_ZH: Record<string, string> = { DE: "德国", US: "美国", GB: "英国", FR: "法国", ES: "西班牙", IT: "意大利", NL: "荷兰", AE: "阿联酋", SA: "沙特", BR: "巴西", MX: "墨西哥", JP: "日本", KR: "韩国", AU: "澳大利亚", CA: "加拿大", IN: "印度", RU: "俄罗斯", TR: "土耳其", PL: "波兰", VN: "越南", TH: "泰国", ID: "印尼", MY: "马来西亚", SG: "新加坡", CN: "中国" };
export function countryLabel(lang: Lang, c?: string | null) {
  if (!c) return lang === "en" ? "Unknown region" : "未知地区";
  try { return new Intl.DisplayNames([lang === "en" ? "en" : "zh-CN"], { type: "region" }).of(c) ?? c; }
  catch { return lang === "zh" ? COUNTRY_ZH[c] ?? c : c; }
}

/** "2026-12-23": the day a moment falls on in a time zone. */
export const dayIn = (timeZone: string, d: Date) => d.toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone });

export function makeFmt(lang: Lang, timeZone: string) {
  const en = lang === "en";
  return {
    fmtDate(d: Date | string | null | undefined, withTime = true) {
      if (!d) return "—";
      const x = typeof d === "string" ? new Date(d) : d;
      return x.toLocaleString(en ? "en-GB" : "zh-CN", { month: en ? "short" : "numeric", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), hour12: false, timeZone });
    },
    fmtDuration(ms: number) {
      if (!ms || ms < 1000) return en ? "<1 s" : "<1 秒";
      const s = Math.round(ms / 1000);
      if (s < 60) return en ? `${s} s` : `${s} 秒`;
      const m = Math.floor(s / 60);
      return en ? `${m} min ${s % 60} s` : `${m} 分 ${s % 60} 秒`;
    },
  };
}
