import { requireMembership } from "@/lib/tenant";
import { signOut } from "@/lib/auth";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { AppTopbar } from "@/components/shell/app-topbar";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const m = await requireMembership();
  async function logout() { "use server"; await signOut({ redirectTo: "/login" }); }
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-text">
      <AppSidebar
        org={{ name: m.org.name }}
        user={{ name: m.user.name ?? "", email: m.user.email, role: m.member.role }}
        logout={logout}
      />
      <div className="relative flex min-w-0 flex-1 flex-col">
        <AppTopbar />
        <main className="min-h-0 flex-1 overflow-y-auto px-3 pb-12 sm:px-6 lg:px-10">
          <div className="mx-auto max-w-[1120px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
