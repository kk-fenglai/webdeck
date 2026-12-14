"use client";
import { themesByFormality } from "@webdeck/deck";
import { useT } from "@/components/i18n";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";

const UPSTREAM = "https://github.com/zarazhangrui/beautiful-html-templates";

/** Thumbnail picker for deck themes. Vault has no image: its tile paints the org's brand colours. */
export function ThemeGrid({ value, onPick, disabled, brand }: {
  value: string;
  onPick: (slug: string) => void;
  disabled?: boolean;
  brand?: { primary?: string; secondary?: string };
}) {
  const t = useT();
  return (
    <div className="p-4">
      <ul role="listbox" aria-label={t("主题")} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {themesByFormality().map((x) => {
          const on = x.slug === value;
          return (
            <li key={x.slug}>
              <button type="button" role="option" aria-selected={on} disabled={disabled} title={x.tagline} onClick={() => onPick(x.slug)}
                className="group block w-full text-left disabled:cursor-not-allowed">
                <span className={`relative block aspect-video w-full overflow-hidden rounded-lg border ${on ? "border-text outline outline-2 outline-text" : "border-line group-hover:border-text"}`}>
                  {x.brand && x.slug === "vault" ? (
                    <span className="flex size-full flex-col items-start justify-end gap-2 p-3" style={{ background: brand?.primary ?? DEFAULT_BRAND.primary }}>
                      <span className="h-0.5 w-10" style={{ background: brand?.secondary ?? DEFAULT_BRAND.secondary }} />
                      <span className="text-sm font-semibold text-white">{x.name}</span>
                    </span>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/themes/${x.slug}.jpg`} alt="" loading="lazy" className="size-full object-cover" />
                  )}
                </span>
                <span className="mt-1.5 block truncate text-sm font-semibold">{x.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs text-muted">
        {t("部分主题改编自 beautiful-html-templates（MIT，© Zara Zhang）")}
        {" "}
        <a href={UPSTREAM} target="_blank" rel="noreferrer" className="underline">GitHub</a>
      </p>
    </div>
  );
}
