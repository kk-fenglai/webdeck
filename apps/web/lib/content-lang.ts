// The language a page is written in, read from what it says. It becomes <html lang> and picks the reader's interface words.
import { decodeEntities, parseFrontmatter, splitSlides, TODO_MARK } from "@webdeck/deck";

/** Frequent short words that set the languages in Latin letters apart. A word two of them share helps neither. */
const LATIN_WORDS: Record<string, Set<string>> = Object.fromEntries(Object.entries({
  en: "the and of to for with from our your is are we you by this that on at or not",
  de: "der die das und mit für von den dem ist sind wir sie ein eine einer auf im zu zur nicht aus bei nach oder unsere ihre werden",
  fr: "le les et pour avec est une nous vous dans du sur votre notre nos aux par au sont ou plus",
  es: "el los las para con por una su sus del nuestro nuestra es más como son al desde",
  pt: "os para com por uma não do dos da das em seu sua nosso nossa são ao mais",
  it: "il gli di per con una del della dei delle che sono nel alla nostro nostra è più da",
  nl: "het een en van voor met zijn op wij ons onze niet uw naar bij de worden",
  pl: "się na jest dla oraz nie od przez są nasz nasze do",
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
/** A heading or a bullet in Latin letters that is no sentence counts this much of one: "SUS304 Stainless Steel" stands in pages of any language. */
const FRAGMENT = 1 / 3;

const matches = (text: string, re: RegExp) => text.match(re) ?? [];
/** Words in Latin letters. A letter on its own (T/T, 12 h) is none, nor is one with a digit in it (SUS304). */
const latinWords = (text: string) => matches(text, /(?<![\p{L}\p{N}])\p{Script=Latin}{2,}(?![\p{L}\p{N}])/gu);
const HAN_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;

/** How many words of each script `text` holds. Two characters of Chinese or Japanese say about as much as one word elsewhere. */
const WORDS: Record<ScriptLang, (text: string) => number> = {
  "zh-CN": (text) => [...matches(text, HAN_RUN).join("")].length / 2,
  ko: (text) => matches(text, /\p{Script=Hangul}+/gu).length,
  ru: (text) => matches(text, /\p{Script=Cyrillic}+/gu).length,
  ar: (text) => matches(text, /\p{Script=Arabic}+/gu).length,
  he: (text) => matches(text, /\p{Script=Hebrew}+/gu).length,
  th: (text) => matches(text, /\p{Script=Thai}/gu).length / 4,
  en: (text) => latinWords(text).length,
};

/** Whether a line says something in its script. In Latin letters it may only name a material, a certificate or a model, so there it takes two of a language's common words. */
const isSentence = (script: ScriptLang, line: string) => {
  if (script !== "en") return true;
  const words = new Set(latinWords(line));
  return Object.values(LATIN_WORDS).some((common) => [...words].filter((w) => common.has(w)).length >= 2);
};

const TABLE_ROW = /^\s*\||\S\s+\|\s+\S/;
/** Chinese company names and addresses, which stand in pages of any language. */
const HAN_NAMES = /\p{Script=Han}{2,20}(?:有限公司|有限责任公司|集团)|(?:\p{Script=Han}{0,8}[省市区县镇乡村路街道号幢栋楼层室][\s\d-]*){2,}/gu;

function latinLang(words: string[], current: string): string {
  const scores = Object.entries(LATIN_WORDS).map(([lang, common]) => ({ lang, n: words.filter((w) => common.has(w)).length })).sort((a, b) => b.n - a.n);
  const [best, second] = scores;
  const own = scores.find((s) => current.toLowerCase().split("-")[0] === s.lang);
  if (best === own) return current;
  if (best.n >= ENOUGH && best.n > second.n && best.n >= CLEARLY * (own?.n ?? 0)) return best.lang;
  return scriptOf(current) === "en" ? current : "en";
}

/**
 * The script the page speaks to its reader in. It leaves `was` when hardly a word of `was` is left, or when another
 * script's sentences clearly outweigh it. Tables count only for the first: a quote in one language often has its
 * specifications in another.
 */
function scriptIn(text: string, was: ScriptLang): ScriptLang {
  const body = text.split("\n").filter((line) => line.trim() && !TABLE_ROW.test(line));
  const all = (s: ScriptLang) => WORDS[s](text);
  const sentences = (s: ScriptLang) => body.filter((line) => isSentence(s, line)).reduce((n, line) => n + WORDS[s](line), 0);
  const speaks = (s: ScriptLang) => FRAGMENT * WORDS[s](body.join("\n")) + (1 - FRAGMENT) * sentences(s);
  const others = SCRIPTS.map((s) => s.lang).filter((s) => s !== was);
  const most = (of: (s: ScriptLang) => number) => others.reduce((a, b) => (of(b) > of(a) ? b : a));
  const present = most(all);
  if (all(was) < ENOUGH && all(present) >= ENOUGH) return present;
  const speaking = most(speaks);
  return sentences(speaking) >= ENOUGH && speaks(speaking) >= CLEARLY * speaks(was) ? speaking : was;
}

/**
 * The language `text` is written in, or `current` when it does not clearly say another. Names, addresses and
 * specifications in another language change nothing.
 */
export function contentLang(text: string, current: string): string {
  const seen = new Set<string>();
  // a phrase repeated on every page counts once
  const plain = text.normalize("NFC").toLowerCase().replace(HAN_NAMES, " ")
    .replace(HAN_RUN, (run) => (seen.has(run) ? " " : (seen.add(run), run)));
  const was = scriptOf(current);
  const script = scriptIn(plain, was);
  if (script === "en") return latinLang(latinWords(plain), current);
  if (script === "zh-CN" && WORDS[script](plain) >= ENOUGH) {
    const share = matches(plain, KANA).length / (2 * WORDS[script](plain));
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

const BLOCK = /<\/?(?:p|div|section|article|header|footer|main|nav|h[1-6]|ul|ol|li|dl|dt|dd|table|blockquote|figcaption|button|br)\b[^>]*>/gi;

/** What a free page's readers read, a line for each block and a "|" row for each table row, as in Markdown. */
export const pageText = (html: string) =>
  decodeEntities(html.replace(/<!--[\s\S]*?-->|<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/\s+/g, " ")
    .replace(/<table\b.*?<\/table\s*>/gi, (table) => `\n${table.replace(/<tr\b[^>]*>/gi, "\n| ").replace(/<[^>]*>/g, " ")}\n`)
    .replace(BLOCK, "\n").replace(/<[^>]*>/g, " ")).replace(TODO_MARK, " $2 ");

/** The language a rendered deck was stored in, which stays while its draft moves on to another; `fallback` when it names none. */
export const htmlLang = (html: string, fallback: string) => html.match(/<html\b[^>]*?\slang="([^"]+)"/i)?.[1] ?? fallback;
