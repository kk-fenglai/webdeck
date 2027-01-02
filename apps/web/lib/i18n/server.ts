import { cache } from "react";
import { cookies, headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { logFailure } from "@/lib/errors";
import { pickLang } from "@/lib/langs";
import { currentUser } from "@/lib/tenant";
import { LANG_HEADER } from "./address";
import { dayIn, LANG_COOKIE, makeFmt, makeT, parseLang, type Lang } from "./core";
import { chooseTimeZone, IP_TIME_ZONE_HEADER, momentIn, TIME_ZONE_COOKIE } from "./time-zone";

/** The language the address stands for (/zh), then this device's choice (the `lang` cookie), then the signed-in user's saved language, then the browser's, then English. */
export const getLang = cache(async (): Promise<Lang> => {
  const address = (await headers()).get(LANG_HEADER);
  if (address) return parseLang(address);
  const cookie = (await cookies()).get(LANG_COOKIE)?.value;
  if (cookie) return parseLang(cookie);
  // the page itself still fails when it needs the account; one that does not opens in the browser's language
  const saved = await currentUser().then((u) => u?.lang, (e) => {
    unstable_rethrow(e);
    logFailure("language", e);
  });
  return parseLang(saved ?? pickLang(["en", "zh"], null, undefined, (await headers()).get("accept-language")));
});

export const getTimeZone = cache(async () => chooseTimeZone((await cookies()).get(TIME_ZONE_COOKIE)?.value, (await headers()).get(IP_TIME_ZONE_HEADER)));

/** The day it is where the person asking is. */
export const today = async () => dayIn(await getTimeZone(), new Date());

/** When the day `days` days before today began, where the person asking is. */
export async function startOfDayBefore(days: number): Promise<Date> {
  const day = new Date(await today());
  day.setUTCDate(day.getUTCDate() - days);
  return momentIn(await getTimeZone(), `${day.toISOString().slice(0, 10)}T00:00:00`);
}

/** t + formatters for the current request's language and time zone. */
export async function getI18n() {
  const [lang, timeZone] = await Promise.all([getLang(), getTimeZone()]);
  return { lang, t: makeT(lang), ...makeFmt(lang, timeZone) };
}
