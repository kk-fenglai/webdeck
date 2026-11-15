import { THEMES, THEME_INDEX, type ThemeSlug } from "./themes.generated";

export type { ThemeSlug };

export type ThemeMeta = {
  slug: string;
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
  /** upstream template this theme was adapted from */
  source?: string;
};

export type ThemeEntry = { meta: ThemeMeta; css: string };

export const DEFAULT_THEME: ThemeSlug = "light";

export const themeIndex: readonly ThemeMeta[] = THEME_INDEX;

export const isThemeSlug = (s: unknown): s is ThemeSlug => typeof s === "string" && Object.hasOwn(THEMES, s);

export const getTheme = (slug: unknown): ThemeEntry => THEMES[isThemeSlug(slug) ? slug : DEFAULT_THEME];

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
