import { cache } from "react";
import { cookies } from "next/headers";
import { LANG_COOKIE, makeFmt, makeT, parseLang, type Lang } from "./core";

export const getLang = cache(async (): Promise<Lang> => parseLang((await cookies()).get(LANG_COOKIE)?.value));

/** t + formatters for the current request's language. */
export async function getI18n() {
  const lang = await getLang();
  return { lang, t: makeT(lang), ...makeFmt(lang) };
}
