// Puts an edit made over an older text into the text there is now. Pure; runs in the browser.
import { applySplice, change, shiftRange } from "../inline-edit";

/** The only place where `run` stands in `all`; -1 when it is not there, or more than once. */
export function onlyPlace(run: string[], all: string[]): number {
  const found = all.flatMap((_, i) => (run.every((x, k) => x === all[i + k]) ? [i] : []));
  return found.length === 1 ? found[0] : -1;
}

/** What stands before the first and after the last of a list, so that they have neighbours too. No line and no slide says this. */
export const TOP = "\ntop", END = "\nend";
/** Lines and the line breaks between them, by turns. */
const partsOf = (text: string) => [TOP, "", ...text.split(/(\n+)/), "", END];

/**
 * Makes in `now` the change that made `text` out of `before`; `now` came out of `before` too. Two texts do not say what
 * became of a line that was changed, or which of two equal lines is the old one. So each changed line has to be there once
 * in both, and all of them, with the line above and the line below, have to stand in both to the letter. For lines that are
 * only added, that goes for the two they come between. Else this is null, and the person is asked.
 */
export function carry(before: string, text: string, now: string): string | null {
  if (before === now) return text;
  const [b, a, n] = [before, text, now].map(partsOf);
  let from = 0, tail = 0;
  while (from < Math.min(a.length, b.length) && b[from] === a[from]) from++;
  while (tail < Math.min(a.length, b.length) - from && b.at(-1 - tail) === a.at(-1 - tail)) tail++;
  const to = b.length - tail;
  // the lines are the even ones
  const above = from - 1 - ((from - 1) % 2), run = b.slice(above, to + (to % 2) + 1), at = onlyPlace(run, n);
  const lines = run.filter((_, i) => i % 2 === 0), about = lines.length > 2 ? lines.slice(1, -1) : lines;
  // a "---" is where a slide ends, as its top and its end are
  const known = about.every((line) => line === "---" || [b, n].every((all) => onlyPlace([line], all) >= 0));
  if (at < 0 || onlyPlace(run, b) < 0 || !known) return null;
  return n.toSpliced(at + from - above, to - from, ...a.slice(from, a.length - tail)).slice(2, -2).join("");
}

/** The same when nobody but this person made `now` out of `before`, by undo or in another place: there is nobody to ask, and what was typed stays. */
export function carryOwn(before: string, text: string, now: string): string {
  const typed = change(before, text), since = change(before, now), end = since.start + since.text.length;
  const [start, stop] = shiftRange([typed.start, typed.end], since) ?? [end, end];
  return applySplice(now, { start, end: stop, text: typed.text });
}
