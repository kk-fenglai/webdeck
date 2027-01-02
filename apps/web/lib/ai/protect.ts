/** Replaces every protected token in `text` with a ⟦n⟧ marker, appending the token to `locked`. */
export function lockProtected(text: string, locked: string[]): string {
  return text.replace(PROTECT, (m) => { locked.push(m); return `⟦${locked.length - 1}⟧`; });
}

const MARKER = /⟦(\d+)⟧/g;
/** The markers in a text, whatever their order, and each ⟦ or ⟧ that is not part of one. */
const markers = (text: string) => (text.match(/⟦\d+⟧|[⟦⟧]/g) ?? []).sort().join(" ");

/**
 * The translation `answer` of the text `sent`, with what `locked` holds put back. Undefined when it cannot be used: there is
 * none, or it does not have each marker of `sent` exactly once, so a number or a link would be lost, wrong or there twice.
 */
export function unlockProtected(sent: string, answer: string | undefined, locked: string[]): string | undefined {
  if (!answer?.trim() || markers(answer) !== markers(sent)) return undefined;
  return answer.replace(MARKER, (_, n) => locked[+n]);
}

/** Whether a text with its markers has words to translate; a number alone has none. */
export const hasWords = (sent: string) => sent.replace(MARKER, "").trim() !== "";

/**
 * What stands in a text and is no words, as the source of a pattern: the AI does not get it, and the glossary does not
 * change it. {{v:key}} and {{chart:key}} are slides' data placeholders: every language renders them from the same published numbers.
 */
export const NOT_WORDS = [
  /<[iI][mM][gG]\b[^>]*>/, /\[\[[^\]]*\]\]/, /\{\{(?:src|v|chart):[^}]*\}\}/, /\]\([^)]*\)/, /`[^`]*`/,
  /https?:\/\/\S+/, /\bwww\.[^\s<>()[\]|*`，。；：、！？（）「」《》【】]+/, /[\w.+%-]{1,64}@[\w-]+(?:\.[\w-]+)+/,
].map((r) => r.source).join("|");
const PROTECT = new RegExp(`${NOT_WORDS}|\\*\\*|\\d[\\d.,%]*\\s?(?:mm|cm|m|kg|g|pcs|sets|USD|EUR|€|\\$|¥)?`, "g");
