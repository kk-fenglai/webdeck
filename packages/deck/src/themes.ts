import { THEME_INDEX, THEME_SLUGS, type ThemeSlug } from "./themes.generated";

export type { ThemeSlug };

export type ThemeMeta = {
  slug: ThemeSlug;
  name: string;
  tagline: string;
  mood: readonly string[];
  tone: readonly string[];
  formality: string;
  density: string;
  scheme: string;
  best_for: string;
  avoid_for: string;
  /** Google Fonts css2 URL, or null for system fonts */
  fonts: string | null;
  /** whether the theme reads --wd-brand / --wd-brand-2 from the org's brand colours */
  brand: boolean;
  /** its background, text and accent as #rrggbb, read from its CSS by gen-runtime */
  colors: { readonly bg: string; readonly fg: string; readonly accent: string };
  /** upstream template this theme was adapted from */
  source?: string;
};

export const DEFAULT_THEME: ThemeSlug = "light";

export const themeIndex: readonly ThemeMeta[] = THEME_INDEX;

export const isThemeSlug = (s: unknown): s is ThemeSlug => typeof s === "string" && THEME_SLUGS.has(s);

/** The theme's metadata, or DEFAULT_THEME's for an unknown slug. Its CSS lives in `@webdeck/deck/theme-css`. */
export const getTheme = (slug: unknown): ThemeMeta => {
  const want = isThemeSlug(slug) ? slug : DEFAULT_THEME;
  return themeIndex.find((t) => t.slug === want)!;
};

const FORMALITY_ORDER = ["high", "medium-high", "medium", "medium-low", "low"];

/** Picker order: most formal first, index order within a level (sort is stable). */
export const themesByFormality = (): readonly ThemeMeta[] => {
  const rank = (t: ThemeMeta) => {
    const i = FORMALITY_ORDER.indexOf(t.formality);
    return i < 0 ? FORMALITY_ORDER.length : i;
  };
  return [...themeIndex].sort((a, b) => rank(a) - rank(b));
};

const AFTER_BASE = "/* @after-base";

/** Theme CSS goes before runtime/webdeck.css; anything after an `@after-base` marker goes after it. */
export const splitThemeCss = (css: string): [before: string, after: string] => {
  const i = css.indexOf(AFTER_BASE);
  return i < 0 ? [css, ""] : [css.slice(0, i), css.slice(i)];
};

export const fontLinks = (href: string | null) =>
  href
    ? '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
      `<link href="${href}" rel="stylesheet">`
    : "";

/** First candidate that names a registered theme, else DEFAULT_THEME. Use at form and DB boundaries. */
export const parseTheme = (...candidates: unknown[]): ThemeSlug => candidates.find(isThemeSlug) ?? DEFAULT_THEME;
