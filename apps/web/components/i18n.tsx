"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { behindChinese } from "@/lib/i18n/address";
import { LANG_COOKIE, makeFmt, makeT, type Lang } from "@/lib/i18n/core";
import { browserTimeZone } from "@/lib/i18n/time-zone";

const Ctx = createContext<{ lang: Lang; timeZone: string; byAddress: boolean; setLang: (l: Lang) => void }>({ lang: "en", timeZone: "UTC", byAddress: false, setLang: () => {} });
const noChanges = () => () => {};

/**
 * Language comes from the `lang` cookie (read by the root layout); switching rewrites it and refreshes server components.
 * With `byAddress` the page is at an address that is always in `lang` (/zh). This stays mounted from one page to the next, so
 * another language, there or behind a link (SiteLink), takes a new load.
 * Times are first written in the zone the server used, so that both write the same text. After that the browser's counts:
 * this stays mounted from a page opened before the browser had said its zone (the landing page, sign-in).
 */
export function I18nProvider({ lang: initial, timeZone: used, byAddress = false, children }: { lang: Lang; timeZone: string; byAddress?: boolean; children: React.ReactNode }) {
  const [lang, setState] = useState(initial);
  const timeZone = useSyncExternalStore(noChanges, () => browserTimeZone() ?? used, () => used);
  const router = useRouter();
  const [, start] = useTransition();
  useEffect(() => { document.documentElement.lang = lang === "en" ? "en" : "zh-CN"; }, [lang]);
  const setLang = useCallback((l: Lang) => {
    document.cookie = `${LANG_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    if (byAddress) {
      if (l !== "zh") location.assign(behindChinese(location.pathname) ?? "/");
      return;
    }
    setState(l);
    start(() => router.refresh());
  }, [router, byAddress]);
  return <Ctx.Provider value={{ lang, timeZone, byAddress, setLang }}>{children}</Ctx.Provider>;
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

/** `onSwitch` hears of a choice once this device has it. */
export function LangSwitch({ className = "", onSwitch }: { className?: string; onSwitch?: (l: Lang) => void }) {
  const { lang, setLang } = useLang();
  const choose = (l: Lang) => { setLang(l); onSwitch?.(l); };
  return (
    <div className={`lang ${className}`} role="group" aria-label={lang === "en" ? "Language" : "语言"}>
      <button type="button" aria-pressed={lang === "en"} onClick={() => choose("en")}>EN</button>
      <button type="button" aria-pressed={lang === "zh"} onClick={() => choose("zh")}>中文</button>
    </div>
  );
}
