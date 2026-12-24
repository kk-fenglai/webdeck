import { ContentFrame } from "@/components/content-frame";
import { coverHref, type ProjectCard } from "@/lib/projects";

// Laid out at 4x the card and scaled down so the viewport stays wide enough for present mode.
const ZOOM = 4;

export function Cover({ card }: { card: ProjectCard }) {
  return (
    <div className="relative aspect-[16/10] overflow-hidden rounded-xl border border-line group-hover:border-line-strong">
      <ContentFrame
        src={coverHref(card)}
        title={card.title}
        loading="lazy"
        tabIndex={-1}
        sandbox="allow-scripts"
        className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
        style={{ width: `${ZOOM * 100}%`, height: `${ZOOM * 100}%`, transform: `scale(${1 / ZOOM})` }}
      />
    </div>
  );
}
