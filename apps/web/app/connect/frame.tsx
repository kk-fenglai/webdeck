import type { ReactNode } from "react";
import { LangSwitch } from "@/components/i18n";

export const BIG = "h-[52px] w-full text-[17px]";
export const TEXT = "mt-4 text-[14px] leading-[1.55] text-muted wrap-anywhere";

/** The pages an AI app sends people to. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[400px]">
        <div className="mb-10 flex items-center justify-between gap-4"><span className="text-[17px] font-semibold">Allpage</span><LangSwitch /></div>
        {children}
      </div>
    </main>
  );
}

export function Says({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <><h1 className="text-[24px] font-normal">{title}</h1><p className={TEXT}>{text}</p>{action && <div className="mt-8">{action}</div>}</>;
}
