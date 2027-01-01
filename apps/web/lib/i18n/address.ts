// The Chinese address of the pages anyone can read. "/" and "/guides/…" follow the reader's language, so a search engine
// only ever sees English there; "/zh" and "/zh/guides/…" are the same pages, always in Chinese.
import type { Lang } from "./core";

/** Request header with the language an address stands for: proxy.ts sets it, getLang() reads it. */
export const LANG_HEADER = "x-webdeck-address-lang";

const PUBLIC = /^\/(?:guides\/[^/]+|privacy|terms)?$/;

/** Where a public page is in `lang`; null for a page that has no address of its own per language. */
export function addressIn(lang: Lang, path: string): string | null {
  if (!PUBLIC.test(path)) return null;
  return lang === "zh" ? `/zh${path === "/" ? "" : path}` : path;
}

/** The page behind a Chinese address, or null when `path` is not one. */
export function behindChinese(path: string): string | null {
  const page = path === "/zh" ? "/" : path.startsWith("/zh/") ? path.slice(3) : "";
  return PUBLIC.test(page) ? page : null;
}
