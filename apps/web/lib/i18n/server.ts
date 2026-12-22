import { cache } from "react";
import { cookies } from "next/headers";
import { currentUser } from "@/lib/tenant";
import { LANG_COOKIE, makeFmt, makeT, parseLang, type Lang } from "./core";

/** This device's choice (the `lang` cookie) first; on a device that has not chosen, the signed-in user's saved language. */
export const getLang = cache(async (): Promise<Lang> => {
  const cookie = (await cookies()).get(LANG_COOKIE)?.value;
  if (cookie) return parseLang(cookie);
  return parseLang((await currentUser())?.lang);
});

/** t + formatters for the current request's language. */
export async function getI18n() {
  const lang = await getLang();
  return { lang, t: makeT(lang), ...makeFmt(lang) };
}
