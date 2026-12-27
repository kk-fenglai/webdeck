import Link from "next/link";
import { projectHref, projectKindLabel, projectOwner, projectSubtitle, type ProjectCard } from "@/lib/projects";
import { getI18n } from "@/lib/i18n/server";
import { Cover } from "./cover";

export async function ProjectGrid({ cards, empty }: { cards: ProjectCard[]; empty: string }) {
  const { t, fmtDate } = await getI18n();
  if (cards.length === 0) return <p className="mt-10 text-[14px] text-muted">{t(empty)}</p>;
  return (
    <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map((card) => {
        const owner = projectOwner(card, t);
        return <Link key={card.id} href={projectHref(card)} className="group block min-w-0">
          <Cover card={card} />
          <div className="mt-3 truncate text-[14px] font-medium">{card.title}</div>
          <div className="mt-0.5 truncate text-[12px] text-muted">
            {[t(projectKindLabel(card)), projectSubtitle(card, t), fmtDate(card.updatedAt)].filter(Boolean).join(" · ")}
          </div>
          {owner && <div title={owner} className="mt-0.5 line-clamp-2 text-[12px] text-muted wrap-anywhere">{owner}</div>}
        </Link>;
      })}
    </div>
  );
}
