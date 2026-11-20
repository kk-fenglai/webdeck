"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useT } from "@/components/i18n";

const NAV = [
  { href: "/dashboard", label: "看板" },
  { href: "/decks", label: "方案" },
  { href: "/reports", label: "汇报" },
  { href: "/knowledge", label: "知识库" },
  { href: "/settings", label: "设置" },
];

export function AdminNav() {
  const path = usePathname();
  const t = useT();
  return (
    <nav className="no-scrollbar order-last flex w-full gap-6 overflow-x-auto lg:order-none lg:w-auto lg:gap-9">
      {NAV.map((n) => {
        const on = path === n.href || path.startsWith(n.href + "/");
        return (
          <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined}
            className={`whitespace-nowrap pb-1 text-[15px] font-medium leading-none transition-colors ${on ? "border-b-2 border-flame text-ink" : "border-b-2 border-transparent text-body hover:text-ink"}`}>
            {t(n.label)}
          </Link>
        );
      })}
    </nav>
  );
}
