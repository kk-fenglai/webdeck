"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LANG_COOKIE, makeFmt, makeT, type Lang } from "@/lib/i18n/core";
import { browserTimeZone } from "@/lib/i18n/time-zone";

const Ctx = createContext<{ lang: Lang; timeZone: string; setLang: (l: Lang) => void }>({ lang: "en", timeZone: "UTC", setLang: () => {} });
const noChanges = () => () => {};

/**
 * Language comes from the `lang` cookie (read by the root layout); switching rewrites it and refreshes server components.
 * Times are first written in the zone the server used, so that both write the same text. After that the browser's counts:
 * this stays mounted from a page opened before the browser had said its zone (the landing page, sign-in).
 */
export function I18nProvider({ lang: initial, timeZone: used, children }: { lang: Lang; timeZone: string; children: React.ReactNode }) {
  const [lang, setState] = useState(initial);
  const timeZone = useSyncExternalStore(noChanges, () => browserTimeZone() ?? used, () => used);
  const router = useRouter();
  const [, start] = useTransition();
  useEffect(() => { document.documentElement.lang = lang === "en" ? "en" : "zh-CN"; }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setState(l);
    document.cookie = `${LANG_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    start(() => router.refresh());
  }, [router]);
  return <Ctx.Provider value={{ lang, timeZone, setLang }}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);

export function useT() {
  const { lang } = useLang();
  return useMemo(() => makeT(lang), [lang]);
}

export function useFmt() {
  const { lang, timeZone } = useLang();
  return useMemo(() => makeFmt(lang, timeZone), [lang, timeZone]);
}

export function LangSwitch({ className = "" }: { className?: string }) {
  const { lang, setLang } = useLang();
  return (
    <div className={`lang ${className}`} role="group" aria-label={lang === "en" ? "Language" : "语言"}>
      <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>EN</button>
      <button type="button" aria-pressed={lang === "zh"} onClick={() => setLang("zh")}>中文</button>
    </div>
  );
}
