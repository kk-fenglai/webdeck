import Link from "next/link";
import { notFound } from "next/navigation";
import { LangSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n/server";
import { currentSiteAdminUser, hasSiteAdmin2FA } from "@/lib/site-admin";
import { LockButton } from "./lock-button";

export const dynamic = "force-dynamic";

export default async function SiteAdminLayout({ children }: { children: React.ReactNode }) {
  const user = await currentSiteAdminUser();
  if (!user) notFound();

  const [verified, { t }] = await Promise.all([hasSiteAdmin2FA(user), getI18n()]);

  return (
    <div className="min-h-screen bg-background text-text">
      <header className="border-b border-line bg-background">
        <div className="mx-auto flex max-w-[1080px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/site-admin" className="text-[16px] font-semibold text-text">
              {t("站长后台")}
            </Link>
            <span className="truncate text-[13px] text-muted">{user.email}</span>
          </div>
          <div className="flex items-center gap-2">
            <LangSwitch />
            {verified && <LockButton />}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1080px] px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
