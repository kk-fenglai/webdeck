// What a customer is told about one piece of Allpage's writing: how much was read and written, what it took from the
// balance and what that left. Shown by the studio, the connector and the balance page. Pure, no DB: the studio needs it too.
import type { Lang } from "@/lib/i18n/core";
import type { Message } from "@/lib/i18n/errors";

/** Files that had words in them, their words, and the words written; stored with the message that asked (deck_messages.work). */
export type Work = { files: number; read: number; wrote: number };
/** `micros` was taken, `left` is the balance right after it. */
export type Receipt = Work & { micros: number; left: number };

/** What someone has left, about what one page costs them, whether little is left, and why nothing can be written with it. In micros. */
export type Money = { left: number; from: number; to: number; low: boolean; short: Message | null };

const HAN = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}";
const LETTERS = `(?:(?![${HAN}])[\\p{L}\\p{N}\\p{M}])+`;
const WORD = new RegExp(`[${HAN}]|${LETTERS}(?:['’.,-]${LETTERS})*`, "gu");
/** The words of a text as Word counts them: each Chinese or Japanese character, and each word or number of other scripts. */
export const wordsIn = (text: string): string[] => text.match(WORD) ?? [];

/** How many words `text` has that `before` did not. */
export function newWords(text: string, before: string): number {
  const had = new Map<string, number>();
  for (const w of wordsIn(before)) had.set(w, (had.get(w) ?? 0) + 1);
  return wordsIn(text).filter((w) => { const n = had.get(w) ?? 0; if (n) had.set(w, n - 1); return !n; }).length;
}

/** "$0.82"; `digits` 4 where amounts are added up. An amount too small to show says so. */
export function dollars(micros: number, digits: 2 | 4 = 2): string {
  const shown = Math.abs(micros) / 1_000_000;
  const least = 10 ** -digits;
  if (micros !== 0 && shown < least / 2) return `<$${least.toFixed(digits)}`;
  return `${micros < 0 ? "−" : ""}$${shown.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function amount(n: number, lang: Lang): string {
  if (lang === "en") return `${n.toLocaleString("en-US")} word${n === 1 ? "" : "s"}`;
  return n >= 10_000 ? `${Number((n / 10_000).toFixed(1))} 万字` : `${n} 字`;
}

/** "Read 3 files (21,000 words), wrote 1,200 words." Empty when it did neither: a picture was drawn, or only colours changed. */
export function workText({ files, read, wrote }: Work, lang: Lang): string {
  const parts = lang === "zh"
    ? [files && `读了 ${files} 份材料共 ${amount(read, lang)}`, wrote && `写出 ${amount(wrote, lang)}`]
    : [files && `read ${files} file${files === 1 ? "" : "s"} (${amount(read, lang)})`, wrote && `wrote ${amount(wrote, lang)}`];
  const text = parts.filter(Boolean).join(lang === "zh" ? "，" : ", ");
  return text && text[0].toUpperCase() + text.slice(1) + (lang === "zh" ? "。" : ".");
}

export function receiptText(r: Receipt, lang: Lang): string {
  const paid = lang === "zh" ? `本次扣 ${dollars(r.micros)}，扣后余额 ${dollars(r.left)}。` : `This took ${dollars(r.micros)} from your balance and left ${dollars(r.left)}.`;
  const work = workText(r, lang);
  return lang === "zh" ? work + paid : [work, paid].filter(Boolean).join(" ");
}
