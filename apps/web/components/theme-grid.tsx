"use client";
import { themesByFormality } from "@webdeck/deck";
import { useT } from "@/components/i18n";
import { DEFAULT_BRAND } from "@/lib/brand-defaults";
import { THEME_PICTURES } from "@/lib/ui/theme-pictures";
import { THEME_TAGLINES } from "@/lib/ui/theme-taglines";

const UPSTREAM = "https://github.com/zarazhangrui/beautiful-html-templates";

/** Readable text colour on a hex background (white on dark, near-black on light). */
const inkOn = (hex: string) => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#ffffff";
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#111111" : "#ffffff";
};

/** Thumbnail picker for deck themes. A theme without a picture is drawn in its own colours, Vault in the org's brand colours. */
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
          const brandBg = brand?.primary ?? DEFAULT_BRAND.primary;
          const { bg, fg, accent } = x.brand ? { bg: brandBg, fg: inkOn(brandBg), accent: brand?.secondary ?? DEFAULT_BRAND.secondary } : x.colors;
          return (
            <li key={x.slug} role="presentation">
              <button type="button" role="option" aria-selected={on} disabled={disabled} title={t(THEME_TAGLINES[x.slug])} onClick={() => onPick(x.slug)}
                className="group block w-full text-left disabled:cursor-not-allowed disabled:opacity-60">
                <span className={`relative block aspect-video w-full overflow-hidden rounded-lg border ${on ? "border-text outline outline-2 outline-text" : "border-line group-enabled:group-hover:border-text"}`}>
                  {THEME_PICTURES.has(x.slug) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/themes/${x.slug}.jpg`} alt="" loading="lazy" className="size-full object-cover" />
                  ) : (
                    <span className="flex size-full flex-col items-start justify-end gap-2 p-3" style={{ background: bg }}>
                      <span className="h-0.5 w-10" style={{ background: accent }} />
                      <span className="text-sm font-semibold" style={{ color: fg }}>{x.name}</span>
                    </span>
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
        <a href={UPSTREAM} target="_blank" rel="noreferrer" className="underline">{t("查看来源")}</a>
      </p>
    </div>
  );
}
