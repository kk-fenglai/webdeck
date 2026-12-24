import { makeT, type Lang } from "@/lib/i18n/core";

/** The language and default title of a new department report, from the interface language of the person who creates it. */
export function reportDefaults(ui: Lang, department: string, period: string): { lang: "zh-CN" | "en"; title: string } {
  const t = makeT(ui);
  return { lang: ui === "zh" ? "zh-CN" : "en", title: t("{department} {period} 汇报", { department, period }) };
}
