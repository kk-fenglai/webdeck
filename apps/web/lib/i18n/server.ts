import { cache } from "react";
import { cookies, headers } from "next/headers";
import { pickLang } from "@/lib/langs";
import { currentUser } from "@/lib/tenant";
import { LANG_COOKIE, makeFmt, makeT, parseLang, type Lang } from "./core";

/** This device's choice (the `lang` cookie), then the signed-in user's saved language, then the browser's, then English. */
export const getLang = cache(async (): Promise<Lang> => {
  const cookie = (await cookies()).get(LANG_COOKIE)?.value;
  if (cookie) return parseLang(cookie);
  const saved = (await currentUser())?.lang;
  return parseLang(saved ?? pickLang(["en", "zh"], null, undefined, (await headers()).get("accept-language")));
});

/** t + formatters for the current request's language. */
export async function getI18n() {
  const lang = await getLang();
  return { lang, t: makeT(lang), ...makeFmt(lang) };
}
