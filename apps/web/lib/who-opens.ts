import type { Lang, T } from "@/lib/i18n/core";

/** The link's settings as its form has them (linkFields). */
export type Opens = { password: string; requireEmail: string; expiresAt: string };

/** One line on who can open a link, and until when. */
export function whoOpens(link: Opens, expired: boolean, t: T, lang: Lang): string {
  if (expired) return t("链接已过期");
  const day = new Date(`${link.expiresAt}T00:00:00Z`);
  const needs = [link.password && t("需要密码才能打开"), link.requireEmail && t("需要留邮箱才能查看")].filter(Boolean);
  return [
    ...(needs.length ? needs : [t("拿到链接的人都能打开")]),
    ...(Number.isNaN(day.getTime()) ? [] : [t("有效期至 {date}", { date: day.toLocaleDateString(lang === "zh" ? "zh-CN" : "en-GB", { timeZone: "UTC", year: "numeric", month: lang === "zh" ? "numeric" : "short", day: "numeric" }) })]),
  ].join(" · ");
}
