// How the languages window learns, after a translation, which texts kept their original. The address carries only where
// they stand in the draft that was translated; the words come from that draft.
import { translatableTexts } from "@/lib/ai/translate";
import { markOf } from "./draft";

const SHOWN = 5;
const LONGEST = 80;

/** Where the texts stand in translatableTexts, in order. */
export type Untranslated = { lang: string; texts: number[] };

/** `untranslated=<mark of the draft>~de:<how many>:<the first of them>~fr:…`, or nothing when every text was translated. */
export function untranslatedQuery(markdown: string, results: Untranslated[]): Record<string, string> {
  const some = results.filter((r) => r.texts.length).map(({ lang, texts }) => `${lang}:${texts.length}:${texts.slice(0, SHOWN).join(".")}`);
  return some.length ? { untranslated: [markOf(markdown), ...some].join("~") } : {};
}

const asRead = (text: string) => {
  const chars = [...text.replace(/\*\*|`|\\(?=\|)/g, "").trim()];
  return chars.length > LONGEST ? `${chars.slice(0, LONGEST).join("")}…` : chars.join("");
};

/** What untranslatedQuery wrote. Nothing when the draft is another one by now; what it could not have written is left out, since anyone can change an address. */
export function untranslatedInUrl(value: string | undefined, markdown: string, langs: string[]): { lang: string; count: number; first: string[] }[] {
  const [mark, ...groups] = value?.split("~") ?? [];
  if (!groups.length || mark !== markOf(markdown)) return [];
  const texts = translatableTexts(markdown);
  const left = new Set(langs);
  return groups.flatMap((group) => {
    const [, lang, n, list] = /^([\w-]+):(\d+):([\d.]+)$/.exec(group) ?? [];
    if (!lang) return [];
    const count = Number(n);
    const at = list.split(".").map(Number);
    const right = at.join(".") === list && at.every((id, i) => id < texts.length && (i === 0 || id > at[i - 1])) && count <= texts.length && at.length === Math.min(count, SHOWN);
    return right && left.delete(lang) ? [{ lang, count, first: at.map((id) => asRead(texts[id])) }] : [];
  });
}
