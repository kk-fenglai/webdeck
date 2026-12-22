// The language a page is written in, read from what it says. It becomes <html lang> and picks the reader's interface words.
import { decodeEntities, parseFrontmatter, splitSlides, TODO_MARK } from "@webdeck/deck";

/** Frequent short words that set the languages in Latin letters apart. A word two of them share helps neither. */
const LATIN_WORDS: Record<string, Set<string>> = Object.fromEntries(Object.entries({
  en: "the and of to for with from our your is are we you by this that on at or not",
  de: "der die das und mit für von den dem ist sind wir sie ein eine einer auf im zu zur nicht aus bei nach oder unsere ihre werden",
  fr: "le les et pour avec est une nous vous dans du sur votre notre nos aux par au sont ou plus",
  es: "el los las y para con por una su sus del nuestro nuestra es más como son al desde",
  pt: "o os e para com por uma não do dos da das em seu sua nosso nossa são ao mais",
  it: "il gli di e per con una del della dei delle che sono nel alla nostro nostra è più da",
  nl: "het een en van voor met zijn op wij ons onze niet uw naar bij de worden",
  pl: "się na jest dla oraz nie od przez są nasz nasze w z i do",
  tr: "ve bir için ile bu olarak daha çok bizim olan",
  vi: "và của cho với là các được không một trong có những",
}).map(([lang, words]) => [lang, new Set(words.split(" "))]));

/** The scripts a page can be in; `lang` is what a page in this script is unless its words say otherwise. */
const SCRIPTS = [
  { lang: "zh-CN", of: /^(zh|ja)\b/i },
  { lang: "ko", of: /^ko\b/i },
  { lang: "ru", of: /^(ru|uk|be|bg|sr|mk|kk)\b/i },
  { lang: "ar", of: /^(ar|fa|ur)\b/i },
  { lang: "he", of: /^he\b/i },
  { lang: "th", of: /^th\b/i },
  { lang: "en", of: null },
] as const;
type ScriptLang = (typeof SCRIPTS)[number]["lang"];
const scriptOf = (lang: string): ScriptLang => SCRIPTS.find((s) => s.of?.test(lang))?.lang ?? "en";

/** Fewer words than this say too little to change a page's language. */
const ENOUGH = 3;
/** A page changes language only when the new one outweighs the old this many times, so an edit to a mixed page does not flip it back and forth. */
const CLEARLY = 1.5;

const matches = (text: string, re: RegExp) => text.match(re) ?? [];

function latinLang(words: string[], current: string): string {
  const scores = Object.entries(LATIN_WORDS).map(([lang, common]) => ({ lang, n: words.filter((w) => common.has(w)).length })).sort((a, b) => b.n - a.n);
  const [best, second] = scores;
  const own = scores.find((s) => current.toLowerCase().split("-")[0] === s.lang);
  if (best === own) return current;
  if (best.n >= ENOUGH && best.n > second.n && best.n >= CLEARLY * (own?.n ?? 0)) return best.lang;
  return scriptOf(current) === "en" ? current : "en";
}

/**
 * The language `text` is written in, or `current` when it does not clearly say another: a Chinese company name in an
 * English page, or English model numbers in a Chinese one, change nothing.
 */
export function contentLang(text: string, current: string): string {
  const plain = text.normalize("NFC").toLowerCase();
  // a name repeated on every page counts once
  const han = [...new Set(matches(plain, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu))].join("");
  const kana = matches(han, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu).length;
  const latin = matches(plain, /(?<![\p{L}\p{N}])\p{Script=Latin}+(?![\p{L}\p{N}])/gu);
  // two characters of Chinese or Japanese say about as much as one word elsewhere
  const weight: Record<ScriptLang, number> = {
    "zh-CN": [...han].length / 2,
    ko: matches(plain, /\p{Script=Hangul}+/gu).length,
    ru: matches(plain, /\p{Script=Cyrillic}+/gu).length,
    ar: matches(plain, /\p{Script=Arabic}+/gu).length,
    he: matches(plain, /\p{Script=Hebrew}+/gu).length,
    th: matches(plain, /\p{Script=Thai}/gu).length / 4,
    en: latin.length,
  };
  const was = scriptOf(current);
  const top = SCRIPTS.reduce<ScriptLang>((a, s) => (weight[s.lang] > weight[a] ? s.lang : a), was);
  const script = top !== was && weight[top] >= ENOUGH && weight[top] >= CLEARLY * weight[was] ? top : was;
  if (script === "en") return latinLang(latin, current);
  if (script === "zh-CN" && weight[script] >= ENOUGH) {
    const share = kana / [...han].length;
    if (share > 0.2) return "ja";
    if (share < 0.05 && !/^zh\b/i.test(current)) return "zh-CN";
  }
  return script === was ? current : script;
}

/** What a slide deck's readers read: no speaker notes, comments, references to data, addresses or placeholder labels. */
export const slidesText = (markdown: string) =>
  splitSlides(parseFrontmatter(markdown).body)
    .map((s) => s.split(/^\?\?\?\s*$/m)[0])
    .join("\n")
    .replace(/<!--[\s\S]*?-->|\{\{[^}]*\}\}|https?:\/\/\S+/g, " ")
    .replace(TODO_MARK, " $2 ");

/** What a free page's readers read. */
export const pageText = (html: string) =>
  decodeEntities(html.replace(/<!--[\s\S]*?-->|<(script|style|head)\b[\s\S]*?<\/\1\s*>|<[^>]*>/gi, " ")).replace(TODO_MARK, " $2 ");

/** The language a rendered deck was stored in, which stays while its draft moves on to another; `fallback` when it names none. */
export const htmlLang = (html: string, fallback: string) => html.match(/<html\b[^>]*?\slang="([^"]+)"/i)?.[1] ?? fallback;
