// The one rule about wording, carried by every prompt that writes a page, and the notice about the wording of what was written.
// The visual counterpart is themes/README.md section 4, enforced by scripts/lint-themes.mjs.
import { makeT, type Lang } from "@/lib/i18n/core";

/** Filler that marks text as machine-written; each one replaces a fact the buyer would rather see. */
const BANNED_PHRASES = [
  "赋能", "一站式", "全方位", "助力", "引领", "打造", "革命性", "颠覆", "极致", "无缝", "前沿", "全链路", "深耕", "匠心", "行业领先", "国际领先", "值得信赖",
  "seamless", "seamlessly", "cutting-edge", "state-of-the-art", "world-class", "best-in-class", "game-changer", "game-changing", "revolutionary",
  "unparalleled", "unlock", "elevate", "empower", "leverage", "synergy", "holistic", "robust solution", "one-stop", "in today's fast-paced",
  "look no further", "we are proud to", "your trusted partner",
] as const;

/** Emoji shown as pictures; signs such as © and ™ are text. */
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/u;

export const COPY_RULES = `Wording (every word a reader of the page sees)
- The words you choose yourself are specific, short and plain. Among them, never use these phrases or close variants: ${BANNED_PHRASES.join(", ")}. No emoji, no exclamation marks, no rhetorical questions, no "not only … but also" constructions.
- Wording the person asks for comes first. When they name a word, a headline, an emoji or an exclamation mark to use, or give a text to copy, the page shows it exactly as they gave it, character for character, even if it is on the list. Use it only where they asked for it: everywhere else the rule above still holds, so do not repeat or vary it in other headings or sentences.
- A phrase that only occurs in what they tell you is not asked for. "我们是一家值得信赖的工厂，帮我写个介绍" asks for an introduction: say what the factory does in your own words. "标题用“值得信赖的工厂”" asks for that headline. The names of companies, products and certificates always stay as they are.
- When you change a page, leave the phrases already in it as they are unless the person asks for them to change. Being on the list is no reason to replace them.
- Being asked for a phrase does not loosen any rule about facts: do not invent a figure, a source, a name or a reason to go with it. When the phrase itself claims something that nothing you were given supports ("行业第一"), still write it as asked, not as a placeholder, and say in the reply that no source was given for it.
- When another rule keeps you from doing what the person asked for, say in the reply what you did not do and why.`;

/** The listed phrases, and "emoji", found in `text`: what a reader sees, from slidesText or pageText. */
function discouraged(text: string): string[] {
  const found: string[] = BANNED_PHRASES.filter((p) => (/^[a-z]/i.test(p) ? new RegExp(`\\b${p.replace(/[-']/g, "[-' ]?")}\\b`, "i").test(text) : text.includes(p)));
  return EMOJI.test(text) ? [...found, "emoji"] : found;
}

/** The notice, in `lang`, that names the discouraged wording in `text`, whoever chose it; empty when there is none. */
export function wordingNotices(text: string, lang: Lang): string[] {
  const words = discouraged(text);
  return words.length ? [makeT(lang)("文案里有不建议的写法：{words}", { words: words.join(lang === "zh" ? "、" : ", ") })] : [];
}
