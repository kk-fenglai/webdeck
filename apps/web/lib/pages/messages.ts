import { translate, translateMsg, type Lang } from "@/lib/i18n/core";

const BUSY = /^(.+) 正在让 AI 修改，请稍等$/;

/** Messages from the page actions and the page chat route, in the interface language; busyMessage carries a name. */
export function translatePageMessage(lang: Lang, s: string): string {
  const busy = s.match(BUSY);
  return busy ? translate(lang, "{name} 正在让 AI 修改，请稍等", { name: busy[1] }) : translateMsg(lang, s);
}
