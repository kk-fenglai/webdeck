import { cache } from "react";
import { cookies, headers } from "next/headers";
import { pickLang } from "@/lib/langs";
import { currentUser } from "@/lib/tenant";
import { dayIn, LANG_COOKIE, makeFmt, makeT, parseLang, type Lang } from "./core";
import { chooseTimeZone, IP_TIME_ZONE_HEADER, TIME_ZONE_COOKIE } from "./time-zone";

/** This device's choice (the `lang` cookie), then the signed-in user's saved language, then the browser's, then English. */
export const getLang = cache(async (): Promise<Lang> => {
  const cookie = (await cookies()).get(LANG_COOKIE)?.value;
  if (cookie) return parseLang(cookie);
  const saved = (await currentUser())?.lang;
  return parseLang(saved ?? pickLang(["en", "zh"], null, undefined, (await headers()).get("accept-language")));
});

export const getTimeZone = cache(async () => chooseTimeZone((await cookies()).get(TIME_ZONE_COOKIE)?.value, (await headers()).get(IP_TIME_ZONE_HEADER)));

/** The day it is where the person asking is. */
export const today = async () => dayIn(await getTimeZone(), new Date());

/** t + formatters for the current request's language and time zone. */
export async function getI18n() {
  const [lang, timeZone] = await Promise.all([getLang(), getTimeZone()]);
  return { lang, t: makeT(lang), ...makeFmt(lang, timeZone) };
}
