import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { signOut } from "@/lib/auth";
import { AdminNav } from "@/components/admin-nav";
import { LogoMark, Wordmark } from "@/components/brand";
import { LangSwitch } from "@/components/i18n";
import { getI18n } from "@/lib/i18n/server";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const m = await requireMembership();
  const { t } = await getI18n();
  async function logout() { "use server"; await signOut({ redirectTo: "/login" }); }
  return (
    <div className="flex min-h-screen flex-col bg-paper">
      <header className="relative z-20 border-b border-line bg-paper">
        <div className="mx-auto flex min-h-[104px] max-w-[1360px] flex-wrap content-center items-center justify-between gap-x-6 gap-y-3 px-6 py-4 lg:h-20 lg:min-h-0 lg:flex-nowrap lg:px-10 lg:py-0">
          <Link href="/dashboard" className="flex min-w-0 items-center gap-2">
            <LogoMark />
            <Wordmark />
            <span className="ml-2 hidden truncate border-l border-line pl-3 font-mono text-[11px] uppercase tracking-[0.12em] text-ash md:inline">{m.org.name}</span>
          </Link>
          <AdminNav />
          <div className="flex items-center gap-4">
            <div className="hidden text-right leading-tight sm:block">
              <div className="max-w-[180px] truncate text-[14px] font-medium text-ink">{m.user.name || m.user.email}</div>
              <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-ash">{t(m.member.role === "admin" ? "管理员" : "业务员")}</div>
            </div>
            <LangSwitch />
            <form action={logout}><button className="btn-ghost h-9 px-3.5 text-[14px]" type="submit">{t("退出")}</button></form>
          </div>
        </div>
      </header>
      <main className="flex-1 px-6 py-8 lg:px-10 lg:py-14">
        <div className="mx-auto max-w-[1280px]">{children}</div>
      </main>
    </div>
  );
}
