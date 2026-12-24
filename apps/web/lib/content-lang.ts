// The language a page is written in: <html lang>, and the reader's interface words. Whoever writes the page names it.
// The text is asked only when nobody did, and then never by which language there is more of: an offer in one language
// may well hold more words of another, in its specifications or a customer's praise.
import { decodeEntities, parseFrontmatter, splitSlides, TODO_MARK } from "@webdeck/deck";
import { pageLang } from "@/lib/first-turn";
import { LANGS } from "@/lib/templates";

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

const KNOWN = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/** A language code as a page stores it ("en" for en-US, "zh-CN" for zh or zh_TW), or null when `raw` names no language. */
export function langCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const { language } = new Intl.Locale(raw.trim().replace(/_/g, "-"));
    if (/^(und|mul|zxx)$/.test(language) || !KNOWN.of(language)) return null;
    return LANGS.find((l) => l.code.split("-")[0] === language)?.code ?? language;
  } catch {
    return null;
  }
}

/** The language an HTML document names on its <html>. */
export const htmlLang = (html: string): string | null => langCode(html.match(/<html\b[^>]*?\slang\s*=\s*["']?([^"'\s>]+)/i)?.[1]);

/** With fewer words than this in a language, a page has hardly any of it. */
const HARDLY = 3;

const matches = (text: string, re: RegExp) => text.match(re) ?? [];
/** Words in Latin letters. A letter on its own (T/T, 12 h) is none, nor is one with a digit in it (SUS304). */
const latinWords = (text: string) => matches(text, /(?<![\p{L}\p{N}])\p{Script=Latin}{2,}(?![\p{L}\p{N}])/gu);
const HAN_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** Chinese company names and addresses, which stand in pages of any language. */
const HAN_NAMES = /\p{Script=Han}{2,20}(?:有限公司|有限责任公司|集团)|(?:\p{Script=Han}{0,8}[省市区县镇乡村路街道号幢栋楼层室][\s\d-]*){2,}/gu;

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

function normal(text: string): string {
  const seen = new Set<string>();
  // a phrase repeated on every page counts once
  return text.normalize("NFC").toLowerCase().replace(HAN_NAMES, " ")
    .replace(HAN_RUN, (run) => (seen.has(run) ? " " : (seen.add(run), run)));
}

/** The language of the script `text` holds most of; null when it hardly holds any. */
function langPresent(text: string): string | null {
  const script = SCRIPTS.map((s) => s.lang).reduce((a, b) => (WORDS[b](text) > WORDS[a](text) ? b : a));
  if (WORDS[script](text) < HARDLY) return null;
  return script === "zh-CN" ? hanLang(text) : script === "en" ? latinLang(text) : script;
}

const hanLang = (text: string) => (matches(text, KANA).length > 0.2 * [...matches(text, HAN_RUN).join("")].length ? "ja" : "zh-CN");

/** The language whose common words `text` has most of; English when none stands out. */
function latinLang(text: string): string {
  const words = latinWords(text);
  const [best, second] = Object.entries(LATIN_WORDS).map(([lang, common]) => ({ lang, n: words.filter((w) => common.has(w)).length })).sort((a, b) => b.n - a.n);
  return best.n >= HARDLY && best.n > second.n ? best.lang : "en";
}

/**
 * The language of a saved page whose writer named none. It stays `current` while the text, its tables and quotations
 * included, still has some of it, and among languages that share a script, where that cannot be told.
 */
export function contentLang(text: string, current: string): string {
  // Greek or Hindi, say: nothing here counts their words
  if (scriptOf(current) === "en" && new Intl.Locale(current).maximize().script !== "Latn") return current;
  const plain = normal(text);
  return WORDS[scriptOf(current)](plain) >= HARDLY ? current : langPresent(plain) ?? current;
}

/** The language of a new page whose writer named none: Chinese or Japanese when it holds any, else what is there, else as its title. */
export function firstLang(text: string, title: string): string {
  const plain = normal(text);
  return WORDS["zh-CN"](plain) >= HARDLY ? hanLang(plain) : langPresent(plain) ?? pageLang(title);
}

/** What a slide deck's readers read: no speaker notes, comments, references to data, addresses or placeholder labels. */
export const slidesText = (markdown: string) =>
  splitSlides(parseFrontmatter(markdown).body)
    .map((s) => s.split(/^\?\?\?\s*$/m)[0])
    .join("\n")
    .replace(/<!--[\s\S]*?-->|\{\{[^}]*\}\}|https?:\/\/\S+/g, " ")
    .replace(TODO_MARK, " $2 ");

/** The language a saved slides page is written in. Pages saved before 2026-12-22 may name another on their <html>. */
export const slidesLang = (page: { html: string; markdown: string }, fallback: string) => contentLang(slidesText(page.markdown), htmlLang(page.html) ?? fallback);

/** What a free page's readers read. */
export const pageText = (html: string) =>
  decodeEntities(html.replace(/<!--[\s\S]*?-->|<(script|style|head)\b[\s\S]*?<\/\1\s*>|<[^>]*>/gi, " ")).replace(TODO_MARK, " $2 ");
