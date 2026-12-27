// Puts an edit made over an older text into the text there is now. Pure; runs in the browser.
import { applySplice, change } from "../inline-edit";

/** `gap`: the line breaks after it, blank lines included. */
type Line = { text: string; gap: string };
const linesOf = (text: string): Line[] => [...text.matchAll(/([^\n]*)(\n+|$)/g)].filter((m) => m[0]).map(([, text, gap]) => ({ text, gap }));

/** Where each line of `was` stands in `is`; null when it is not there, or when it cannot be told which of several it is. */
function follow(was: string[], is: string[]): (number | null)[] {
  const count = (all: string[]) => all.reduce((n, line) => n.set(line, (n.get(line) ?? 0) + 1), new Map<string, number>());
  const [inWas, inIs] = [count(was), count(is)];
  const once = (line: string) => inWas.get(line) === 1 && inIs.get(line) === 1;
  if (was.every((line) => once(line) || !inIs.has(line))) return was.map((line) => (inIs.has(line) ? is.indexOf(line) : null));

  // The longest runs of lines both have, counted from the front and from the back: a line is found when every way to
  // match that many has it in the same place.
  const [w, h] = [is.length + 1, was.length];
  const front = new Uint32Array(w * (h + 1)), back = new Uint32Array(w * (h + 1));
  for (let i = 1; i <= h; i++) for (let j = 1; j < w; j++) front[i * w + j] = was[i - 1] === is[j - 1] ? front[(i - 1) * w + j - 1] + 1 : Math.max(front[(i - 1) * w + j], front[i * w + j - 1]);
  for (let i = h - 1; i >= 0; i--) for (let j = w - 2; j >= 0; j--) back[i * w + j] = was[i] === is[j] ? back[(i + 1) * w + j + 1] + 1 : Math.max(back[(i + 1) * w + j], back[i * w + j + 1]);
  const most = back[0];
  return was.map((line, i) => {
    if (once(line)) return is.indexOf(line);
    for (let j = 0; j < w; j++) if (front[i * w + j] + back[(i + 1) * w + j] === most) return null;
    const at = is.flatMap((other, j) => (other === line && front[i * w + j] + 1 + back[(i + 1) * w + j + 1] === most ? [j] : []));
    return at.length === 1 ? at[0] : null;
  });
}

/** How much of the words of two lines is the same at their beginning and end, from 0 to 1. */
function likeness(a: string, b: string): number {
  const words = (s: string) => s.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  const { start, end } = change(a, b);
  return (words(a.slice(0, start)) + words(a.slice(end))) / Math.max(words(a), words(b), 1);
}

/** Two changes of one line, together; null when they are about the same words. */
function both(was: string, mine: string, theirs: string): string | null {
  const m = change(was, mine), t = change(was, theirs);
  if (m.start >= t.end) { const by = t.text.length - (t.end - t.start); return applySplice(theirs, { start: m.start + by, end: m.end + by, text: m.text }); }
  return m.end <= t.start ? applySplice(theirs, m) : null;
}

/**
 * Makes in `now` the change that made `text` out of `before`; `now` came out of `before` too, in any number of places.
 * The change goes where the lines it is about are now. Null when somebody changed the same words, or took them away:
 * then only the person can say.
 */
export function carry(before: string, text: string, now: string): string | null {
  const [b, a, n] = [before, text, now].map(linesOf);
  const most = Math.min(a.length, b.length);
  let from = 0, tail = 0;
  while (from < most && b[from].text === a[from].text) from++;
  while (tail < most - from && b.at(-1 - tail)!.text === a.at(-1 - tail)!.text) tail++;
  const to = b.length - tail, made = a.slice(from, a.length - tail);

  const at = follow(b.map((l) => l.text), n.map((l) => l.text));
  /** The line of `now` that somebody made out of line `i`: the one most like it, and like no other as much. Null when the line may still stand there as it was. */
  const changed = (i: number): number | null => {
    if (n.some((l) => l.text === b[i].text)) return null;
    const best = (all: number[], like: (k: number) => number) => {
      const top = Math.max(0, ...all.map(like)), found = all.filter((k) => like(k) === top);
      return top >= 0.5 && found.length === 1 ? found[0] : null;
    };
    const taken = new Set(at), free = n.map((_, j) => j).filter((j) => !taken.has(j));
    const j = best(free, (k) => likeness(b[i].text, n[k].text));
    return j !== null && best(b.map((_, k) => k).filter((k) => at[k] === null), (k) => likeness(b[k].text, n[j].text)) === i ? j : null;
  };
  /** The gap after a line: this person's, unless it is not theirs that changed. */
  const gap = (was: Line, is: Line, there: Line) => (is.gap === was.gap ? there.gap : is.gap);

  const out = n.map((line) => [line]);
  for (let i = 0; i < b.length; i++) {
    const j = at[i], is = i < from ? a[i] : i >= to ? a[i + a.length - b.length] : null;
    if (is && j !== null && n[j].gap === b[i].gap) out[j] = [{ ...n[j], gap: is.gap }];
  }
  if (to === from && made.length) {
    const last = made.at(-1)!, after = from ? at[from - 1] ?? changed(from - 1) : null, next = to < b.length ? at[to] : null;
    if (after !== null) out[after] = [{ ...n[after], gap: a[from - 1].gap }, ...made.slice(0, -1), { ...last, gap: gap(b[from - 1], last, n[after]) }];
    else if (next !== null) out[next].unshift(...made);
    else if (!from) out[0].unshift(...made);
    else return null;
  } else if (to - from === 1 && made.length === 1) {
    const j = at[from] ?? changed(from), line = j === null ? null : at[from] === j ? made[0].text : both(b[from].text, made[0].text, n[j].text);
    if (j === null || line === null) return null;
    out[j] = [{ text: line, gap: gap(b[from], made[0], n[j]) }];
  } else if (to > from) {
    const there = at.slice(from, to);
    if (there.some((j) => j === null)) return null;
    there.forEach((j) => { out[j!] = []; });
    if (made.length) out[there[0]!] = [...made.slice(0, -1), { ...made.at(-1)!, gap: gap(b[to - 1], made.at(-1)!, n[there.at(-1)!]) }];
  }
  const all = out.flat();
  return all.map((line, i) => line.text + (i < all.length - 1 ? line.gap || "\n" : line.gap)).join("");
}
