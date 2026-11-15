import Link from "next/link";
import { buildDeck, getTheme, parseFrontmatter, splitSlides, type ThemeSlug } from "@webdeck/deck";
import type { decks } from "@/lib/db/schema";
import { getI18n } from "@/lib/i18n/server";
import { setDeckTheme } from "../actions";

type Deck = typeof decks.$inferSelect;

// The iframe is laid out at 4× the card and scaled down, so its viewport stays wide enough for present mode.
const ZOOM = 4;
const THUMB_HEAD = '<meta name="webdeck:mode" content="present"><style>.wd-counter,.wd-progress{display:none!important}body.wd-present .slide{box-shadow:none}</style>\n';

/** The deck's real cover in each candidate theme. Content and style are separate, so previews cost no model call. */
export async function ThemePicker({ deck, slugs, brand }: { deck: Deck; slugs: ThemeSlug[]; brand: { primary?: string; secondary?: string } }) {
  const { t } = await getI18n();
  const { body } = parseFrontmatter(deck.markdown);
  const cover = splitSlides(body)[0] ?? "";
  const pick = slugs.join(",");
  return (
    <section className="card mb-6">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <div>
          <div className="label">{t("选一个风格")}</div>
          <p className="text-[13px] text-body">{t("同一份内容套三种风格，点一下就换，随时可以在「信息」里再改。")}</p>
        </div>
        <Link href={`/decks/${deck.id}`} className="text-[13px] text-ash hover:text-ink">{t("收起")}</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {slugs.map((slug) => {
          const { meta } = getTheme(slug);
          const html = buildDeck(cover, { meta: { title: deck.title, lang: deck.lang, theme: slug }, brand, head: THUMB_HEAD }).html;
          const current = deck.theme === slug;
          return (
            <form key={slug} action={setDeckTheme}>
              <input type="hidden" name="id" value={deck.id} />
              <input type="hidden" name="theme" value={slug} />
              <input type="hidden" name="pick" value={pick} />
              <button type="submit" className={`block w-full overflow-hidden rounded-lg border text-start transition ${current ? "border-ink ring-2 ring-ink" : "border-line hover:border-ink"}`} aria-pressed={current}>
                <div className="relative w-full overflow-hidden" style={{ aspectRatio: "16 / 9" }}>
                  <iframe srcDoc={html} title={meta.name} tabIndex={-1} sandbox="allow-scripts" className="pointer-events-none absolute left-0 top-0 origin-top-left border-0" style={{ width: `${ZOOM * 100}%`, height: `${ZOOM * 100}%`, transform: `scale(${1 / ZOOM})` }} />
                </div>
                <div className="border-t border-line px-3 py-2">
                  <div className="text-[13px] font-medium text-ink">{meta.name}{current && <span className="ml-2 text-ash">{t("当前")}</span>}</div>
                  <div className="text-[12px] leading-snug text-ash">{meta.tagline}</div>
                </div>
              </button>
            </form>
          );
        })}
      </div>
    </section>
  );
}
