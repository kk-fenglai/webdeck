import { buildDeck } from "@webdeck/deck";
import type { ProjectCard } from "@/lib/projects";

// Laid out at 4x the card and scaled down so the viewport stays wide enough for present mode.
const ZOOM = 4;
const THUMB_HEAD = '<meta name="webdeck:mode" content="present"><style>.wd-counter,.wd-progress{display:none!important}body.wd-present .slide{box-shadow:none}</style>\n';

export function Cover({ card, brand }: { card: ProjectCard; brand: { primary?: string; secondary?: string } }) {
  const html = buildDeck(card.cover, { meta: { title: card.title, lang: card.lang, theme: card.theme }, brand, head: THUMB_HEAD }).html;
  return (
    <div className="relative aspect-[16/10] overflow-hidden rounded-xl border border-line group-hover:border-line-strong">
      <iframe
        srcDoc={html}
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
