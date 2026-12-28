"use client";
import { Menu } from "lucide-react";
import { LangSwitch, useT } from "@/components/i18n";
import { rememberLanguage } from "@/app/(admin)/settings/account/actions";
import { DRAWER_EVENT } from "./app-sidebar";

export function AppTopbar() {
  const t = useT();
  return (
    <header className="relative flex h-[61px] shrink-0 items-center px-4">
      <button type="button" onClick={() => window.dispatchEvent(new Event(DRAWER_EVENT))} aria-label={t("打开菜单")}
        className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-hover lg:hidden">
        <Menu size={20} />
      </button>
      <span className="absolute left-1/2 -translate-x-1/2 text-base font-semibold lg:hidden">Allpage</span>
      <div className="ml-auto"><LangSwitch onSwitch={(l) => { rememberLanguage(l).catch(() => {}); }} /></div>
    </header>
  );
}
