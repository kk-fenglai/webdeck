// Copy rules shared by every prompt that writes customer-facing text, plus a checker for the result.
// The visual counterpart is themes/README.md section 4, enforced by scripts/lint-themes.mjs.

/** Filler that marks text as machine-written; each one replaces a fact the buyer would rather see. */
export const BANNED_PHRASES = [
  "赋能", "一站式", "全方位", "助力", "引领", "打造", "革命性", "颠覆", "极致", "无缝", "前沿", "全链路", "深耕", "匠心", "行业领先", "国际领先", "值得信赖",
  "seamless", "seamlessly", "cutting-edge", "state-of-the-art", "world-class", "best-in-class", "game-changer", "game-changing", "revolutionary",
  "unparalleled", "unlock", "elevate", "empower", "leverage", "synergy", "holistic", "robust solution", "one-stop", "in today's fast-paced",
  "look no further", "we are proud to", "your trusted partner",
] as const;

const EMOJI = /\p{Extended_Pictographic}/u;

export const COPY_RULES = `Voice rules (these apply to every word the customer reads)
- Write like an experienced export manager writing to a buyer they respect: specific, short, plain.
- Every claim carries its fact: a number, a certificate, a named customer, a date. If you have no fact, cut the claim or write a [[TODO: …]] placeholder.
- Never use these phrases or close variants: ${BANNED_PHRASES.join(", ")}.
- No emoji, no exclamation marks, no rhetorical questions, no "not only … but also" constructions.
- The deck is read by the customer on their own, often on a phone: each slide must make sense alone. Keep within the slide limits below; if content does not fit, cut the weakest point rather than shrinking it.`;

/** Banned phrases and emoji found in customer-facing Markdown (front matter, notes and source chips excluded). */
export function findStyleProblems(markdown: string): string[] {
  const text = markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
    .replace(/^\?\?\?[\s\S]*?(?=^---\s*$|$(?![\s\S]))/gm, "")
    .replace(/\{\{src[:：][^}]*\}\}/g, "");
  const lower = text.toLowerCase();
  const found: string[] = BANNED_PHRASES.filter((p) => (/^[a-z]/i.test(p) ? new RegExp(`\\b${p.replace(/[-']/g, "[-' ]?")}\\b`, "i").test(lower) : text.includes(p)));
  if (EMOJI.test(text)) found.push("emoji");
  return found;
}
