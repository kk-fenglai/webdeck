// Two people changed the same slides: puts both sets of changes together slide by slide, or says which slides only a
// person can decide. Pure; runs in the browser.
import { parseFrontmatter } from "../../../../packages/deck/src/markdown";
import { carry, END, onlyPlace, TOP } from "./carry";
import { assembleMarkdown, reportSlides } from "./turn";

/** `slides`: the slides (from 0) both sides changed; null when slides were added, removed or cannot be matched, so the whole is to be decided. */
export type Conflict = { slides: number[] | null };
export type Merge = { merged: string } | { conflict: Conflict };

const frontOf = (markdown: string) => markdown.slice(0, markdown.length - parseFrontmatter(markdown).body.length);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Whether `side` moved at least one unchanged slide from `base` to a different position. */
function hasMoved(base: string[], side: string[]): boolean {
  for (let i = 0; i < base.length; i++) {
    if (side[i] === base[i]) continue;
    for (let j = 0; j < side.length; j++) {
      if (j !== i && side[j] !== base[j] && side[j] === base[i]) return true;
    }
  }
  return false;
}

/**
 * When `side` is an unambiguous pure reordering of `base` (same slides, no text edits, no duplicate-slide ambiguity
 * among moved slides), returns `perm` such that `side[j] === base[perm[j]]`. Otherwise null.
 */
function purePermutation(base: string[], side: string[]): number[] | null {
  const perm = new Array<number>(base.length).fill(-1);
  const used = new Set<number>();
  for (let i = 0; i < base.length; i++) {
    if (side[i] === base[i]) { perm[i] = i; used.add(i); }
  }
  const counts = new Map<string, number[]>();
  for (let i = 0; i < base.length; i++) {
    if (used.has(i)) continue;
    const list = counts.get(base[i]) ?? [];
    list.push(i);
    counts.set(base[i], list);
  }
  for (let j = 0; j < side.length; j++) {
    if (perm[j] !== -1) continue;
    const list = counts.get(side[j]);
    if (!list || list.length !== 1) return null;
    const src = list[0];
    if (used.has(src)) return null;
    perm[j] = src;
    used.add(src);
  }
  return perm;
}

/**
 * `mine` and `theirs` were both made from `base`. They are put together only when neither side added or removed a slide
 * and no slide was changed differently by both (a pure reorder on one side composes with text edits on the other; any
 * conflicting reorder asks about the whole deck so no slide is ever dropped or duplicated). With `prefer`, a person has
 * decided: that side wins where both changed.
 */
export function mergeDrafts(base: string, mine: string, theirs: string, prefer?: "mine" | "theirs"): Merge {
  if (mine === theirs || mine === base) return { merged: theirs };
  if (theirs === base) return { merged: mine };
  const whole = (): Merge => (prefer ? { merged: prefer === "mine" ? mine : theirs } : { conflict: { slides: null } });

  const [b, m, t] = [base, mine, theirs].map(reportSlides);
  if (!b.length || m.length !== b.length || t.length !== b.length) return whole();
  const [bf, mf, tf] = [base, mine, theirs].map(frontOf);
  if (mf !== bf && tf !== bf && mf !== tf) return whole();

  const [mMoved, tMoved] = [hasMoved(b, m), hasMoved(b, t)];
  if (mMoved || tMoved) {
    if (mMoved && tMoved) return whole();
    const perm = mMoved ? purePermutation(b, m) : purePermutation(b, t);
    if (!perm) return whole();
    const other = mMoved ? t : m;
    const slides = perm.map((i) => other[i]);
    const front = mf !== bf ? mf : tf;
    const merged = front + assembleMarkdown("", slides, null);
    return same(reportSlides(merged), slides) && frontOf(merged) === front ? { merged } : whole();
  }

  const both = b.flatMap((was, i) => (m[i] !== was && t[i] !== was && m[i] !== t[i] ? [i] : []));
  if (both.length && !prefer) return { conflict: { slides: both } };
  const slides = b.map((was, i) => (both.includes(i) ? (prefer === "mine" ? m[i] : t[i]) : m[i] !== was ? m[i] : t[i]));
  const front = mf !== bf ? mf : tf;
  const merged = front + assembleMarkdown("", slides, null);
  // an unclosed code block in one slide can swallow the next
  return same(reportSlides(merged), slides) && frontOf(merged) === front ? { merged } : whole();
}

/** An edit in the text there is now. When it cannot be put there: `mine` has this person's own slide `slide`, made from `was`, in place of the one there; `slide` is null when the whole of both is to be decided. */
export type Edited = { merged: string } | { mine: string; slide: number | null; was: string };

/** Where slide `at` of `was` is in `is`: nobody changed it and there is one like it, or it is the one slide between two that nobody changed. Null when that is not certain. */
export function slideNow(was: string[], is: string[], at: number): number | null {
  if (onlyPlace([was[at]], was) >= 0) {
    const same = onlyPlace([was[at]], is);
    if (same >= 0) return same;
  }
  const [w, n] = [was, is].map((all) => [TOP, ...all, END]), [above, below] = [w[at], w[at + 2]];
  const i = onlyPlace([above], n), sure = i >= 0 && onlyPlace([below], n) === i + 2 && onlyPlace([above], w) >= 0 && onlyPlace([below], w) >= 0;
  return sure ? i : null;
}

/** An edit made in a page that still shows `before` while the slides say `now`: puts that edit into `now`, in its slide or, when it is not certain which that is, in the whole text. */
export function editOver(before: string, after: string, now: string): Edited {
  if (before === now) return { merged: after };
  const [b, a, n] = [before, after, now].map(reportSlides);
  const changed = a.length === b.length ? b.flatMap((slide, i) => (slide !== a[i] ? [i] : [])) : [];
  const at = changed.length === 1 ? changed[0] : null, to = at === null ? null : slideNow(b, n, at);
  const merged = at === null || to === null ? carry(before, after, now) : carry(b[at], a[at], n[to]);
  if (merged !== null) return { merged: to === null ? merged : assembleMarkdown(now, [merged], to, 1) };
  const slide = to ?? (at !== null && n.length === b.length && n[at] !== b[at] ? at : null);
  return at === null || slide === null ? { mine: after, slide: null, was: "" } : { mine: assembleMarkdown(now, [a[at]], slide, 1), slide, was: b[at] };
}

/** The text an edit that could not be put into `saved` was made from: `mergeDrafts` then finds what both changed. Empty when that is the whole. */
export const madeFrom = (saved: string, { slide, was }: { slide: number | null; was: string }): string =>
  slide !== null && slide < reportSlides(saved).length ? assembleMarkdown(saved, [was], slide, 1) : "";

/** What of `markdown` a conflict is about, to copy. */
export const conflictText = (markdown: string, { slides }: Conflict) =>
  slides ? reportSlides(markdown).filter((_, i) => slides.includes(i)).join("\n\n---\n\n") : markdown;
