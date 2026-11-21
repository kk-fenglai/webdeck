import Link from "next/link";
import { projectHref, projectSubtitle, type ProjectCard } from "@/lib/projects";
import { getI18n } from "@/lib/i18n/server";
import { Cover } from "./cover";

export async function ProjectGrid({ cards, brand }: { cards: ProjectCard[]; brand: { primary?: string; secondary?: string } }) {
  const { t, fmtDate } = await getI18n();
  if (cards.length === 0) return <p className="mt-10 text-[14px] text-muted">{t("还没有工程。在上面说一句要做什么。")}</p>;
  return (
    <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((card) => (
        <Link key={card.id} href={projectHref(card)} className="group block min-w-0">
          <Cover card={card} brand={brand} />
          <div className="mt-3 truncate text-[14px] font-medium">{card.title}</div>
          <div className="mt-0.5 truncate text-[12px] text-muted">
            {[t(card.kind === "report" ? "汇报" : "方案"), projectSubtitle(card, t), fmtDate(card.updatedAt)].filter(Boolean).join(" · ")}
          </div>
        </Link>
      ))}
    </div>
  );
}
