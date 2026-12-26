// Whether a translation belongs to a text. Pure, no DB.
import type { deckTranslations } from "@/lib/db/schema";

type Translation = Pick<typeof deckTranslations.$inferSelect, "lang" | "sourceMarkdown" | "sourceVersionId">;

/**
 * What a translation stored with its source_markdown has as its source_version_id. Versions of the site from before that
 * column write a version's id or nothing there each time they translate, and leave source_markdown as it was: without this
 * mark it is not the text they translated.
 */
export const SOURCE_KEPT = "source_markdown";

/** Without the empty lines, the spaces around each line and the kind of line break. */
const written = (markdown: string) => markdown.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean).join("\n");

/** Whether `t` was made from `original`. When it is not known what it was made from, it was not. */
export const isTranslationOf = (t: Omit<Translation, "lang">, original: string) =>
  t.sourceVersionId === SOURCE_KEPT && t.sourceMarkdown !== null && written(t.sourceMarkdown) === written(original);

/** The languages whose translation is not of `original`: those that keep the page they have on the link (`live`), and those that have none there. */
export type OutdatedLangs = { kept: string[]; off: string[] };
export function outdatedLangs(translations: Translation[], original: string, live: string[]): OutdatedLangs {
  const old = translations.filter((t) => !isTranslationOf(t, original)).map((t) => t.lang);
  return { kept: old.filter((l) => live.includes(l)), off: old.filter((l) => !live.includes(l)) };
}
