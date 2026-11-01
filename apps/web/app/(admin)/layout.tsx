import Link from "next/link";
import { requireMembership } from "@/lib/tenant";
import { signOut } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const m = await requireMembership();
  async function logout() { "use server"; await signOut({ redirectTo: "/login" }); }
  const nav = [
    { href: "/", label: "看板" },
    { href: "/decks", label: "方案" },
    { href: "/knowledge", label: "知识库" },
    { href: "/settings", label: "设置" },
  ];
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="flex items-center justify-between gap-4 border-b border-black/[.08] bg-white px-4 py-3 md:w-[220px] md:flex-col md:items-stretch md:border-b-0 md:border-r md:px-5 md:py-6">
        <div>
          <Link href="/" className="flex items-center gap-2">
            <span className="inline-block size-6 rounded-full bg-[radial-gradient(circle_at_68%_40%,#000_0_18%,transparent_60%),radial-gradient(circle,transparent_0_55%,#000_56%_58%,transparent_60%)]" />
            <span className="font-serif text-[20px]">WebDeck</span>
          </Link>
          <div className="mt-1 hidden truncate text-[12px] text-black/50 md:block">{m.org.name}</div>
        </div>
        <nav className="flex gap-1 md:mt-8 md:flex-col">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="rounded-full px-3 py-1.5 font-mono text-[12px] uppercase tracking-[-0.01em] text-black/70 hover:bg-black/[.06] hover:text-black">{n.label}</Link>
          ))}
        </nav>
        <div className="md:mt-auto">
          <div className="hidden text-[12px] text-black/60 md:block">
            <div className="truncate">{m.user.name || m.user.email}</div>
            <div className="text-black/40">{m.member.role === "admin" ? "管理员" : "业务员"}</div>
          </div>
          <form action={logout}><button className="mt-1 font-mono text-[11px] uppercase text-black/40 hover:text-black" type="submit">退出</button></form>
        </div>
      </aside>
      <main className="flex-1 px-4 py-6 md:px-10 md:py-10">
        <div className="mx-auto max-w-[1200px]">{children}</div>
      </main>
    </div>
  );
}
