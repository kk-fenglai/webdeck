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

/** The parts of a colour from 0 to 1: #rrggbb, #rgb, or either without its #. */
const parts = (colour: string): number[] | null => {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour.trim())?.[1], hex = digits?.length === 3 ? digits.replace(/./g, "$&$&") : digits;
  return hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) : null;
};
const luminance = (colour: number[]) => colour.reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), 0);

/** Whether a cover in this colour needs dark text: white at 85 %, as the sentences on a cover are, would be below 3:1 on it. */
export const needsDarkText = (cover: string): boolean => {
  const c = parts(cover);
  return !!c && (luminance(c.map((v) => v * 0.15 + 0.85)) + 0.05) / (luminance(c) + 0.05) < 3;
};

/** How light a cover is, for the colours of a chart on it, from dark to pale. These are light on the first two and dark on the others. */
export type CoverTone = "dark" | "middle" | "bright" | "light" | "pale";
export const coverTone = (cover: string): CoverTone => {
  const c = parts(cover), light = c ? luminance(c) : 0;
  if (light <= 0.255) return light < 0.148 ? "dark" : "middle";
  // a cover darkens by 22 % towards its foot: dark colours have to stand out there too
  if (luminance(c!.map((v) => v * 0.78)) < 0.1765) return "bright";
  return light < 0.62 ? "light" : "pale";
};
