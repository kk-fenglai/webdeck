// Two people changed the same slides: puts both sets of changes together slide by slide, or says which slides only a
// person can decide. Pure; runs in the browser.
import { parseFrontmatter } from "../../../../packages/deck/src/markdown";
import { carry } from "../inline-edit";
import { assembleMarkdown, reportSlides } from "./turn";

/** `slides`: the slides (from 0) both sides changed; null when slides were added, removed or cannot be matched, so the whole is to be decided. */
export type Conflict = { slides: number[] | null };
export type Merge = { merged: string } | { conflict: Conflict };

const frontOf = (markdown: string) => markdown.slice(0, markdown.length - parseFrontmatter(markdown).body.length);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * `mine` and `theirs` were both made from `base`. They are put together only when neither side added or removed a slide
 * and no slide was changed differently by both. With `prefer`, a person has decided: that side wins where both changed.
 */
export function mergeDrafts(base: string, mine: string, theirs: string, prefer?: "mine" | "theirs"): Merge {
  if (mine === theirs || mine === base) return { merged: theirs };
  if (theirs === base) return { merged: mine };
  const whole = (): Merge => (prefer ? { merged: prefer === "mine" ? mine : theirs } : { conflict: { slides: null } });

  const [b, m, t] = [base, mine, theirs].map(reportSlides);
  if (!b.length || m.length !== b.length || t.length !== b.length) return whole();
  const [bf, mf, tf] = [base, mine, theirs].map(frontOf);
  if (mf !== bf && tf !== bf && mf !== tf) return whole();

  const both = b.flatMap((was, i) => (m[i] !== was && t[i] !== was && m[i] !== t[i] ? [i] : []));
  if (both.length && !prefer) return { conflict: { slides: both } };
  const slides = b.map((was, i) => (both.includes(i) ? (prefer === "mine" ? m[i] : t[i]) : m[i] !== was ? m[i] : t[i]));
  const front = mf !== bf ? mf : tf;
  const merged = front + assembleMarkdown("", slides, null);
  // an unclosed code block in one slide can swallow the next
  return same(reportSlides(merged), slides) && frontOf(merged) === front ? { merged } : whole();
}

/**
 * An edit made in a page that still shows `before` while the slides say `now`: gives `now` with that edit in it. One edit
 * changes one slide, which is found by its text, or by its number when somebody else changed that slide too.
 */
export function editOver(before: string, after: string, now: string): string {
  if (before === now) return after;
  const [b, a, n] = [before, after, now].map(reportSlides);
  const at = b.findIndex((slide, i) => slide !== a[i]);
  if (at < 0 || a.length !== b.length) return carry(before, after, now);
  const found = n.indexOf(b[at]);
  const to = found >= 0 && found === n.lastIndexOf(b[at]) ? found : n.length === b.length ? at : -1;
  return to < 0 ? carry(before, after, now) : assembleMarkdown(now, [carry(b[at], a[at], n[to])], to, 1);
}

/** What of `markdown` a conflict is about, to copy. */
export const conflictText = (markdown: string, { slides }: Conflict) =>
  slides ? reportSlides(markdown).filter((_, i) => slides.includes(i)).join("\n\n---\n\n") : markdown;
