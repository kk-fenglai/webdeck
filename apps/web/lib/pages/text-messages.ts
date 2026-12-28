// What the preview of a free page and the studio around it tell each other while somebody changes its words by hand.
// Pure; runs in the browser. The page's own scripts can send all of this too, so nothing in it is ever saved: it only
// says where the words are that the pointer is on. What they say comes from the server's list, and what is typed stays here.

/** On the tag right around them: the numbers of the runs of words in it. */
export const RUN_MARK = "data-wd-text";
/** The element of the preview's outer page that holds the version it shows and the words of its runs. */
export const TEXTS_ID = "wd-texts";

/**
 * One character of the space between words that HTML folds into one and that nobody sees at the ends of a text. Every
 * other space, such as &nbsp; or the full-width one, is a character somebody put there. What JavaScript's trim() and \s
 * take for space is more than this: they are not used on the words of a page. A pattern, for EDIT_RUNTIME too.
 */
export const SPACE = "[ \\t\\n\\r\\f]";
const FOLDS = new RegExp(`${SPACE}+`, "g"), LINE_BREAKS = new RegExp(`${SPACE}*[\\r\\n]${SPACE}*`, "g");
/** The words of a run as they are read. */
export const collapsed = (text: string) => text.replace(FOLDS, " ").replace(/^ | $/g, "");
/** Text typed or pasted over several lines, in one. */
export const inOneLine = (text: string) => text.replace(LINE_BREAKS, " ");
/** Whether there is anything to read: spaces alone, of whichever kind, are no words. */
export const hasWords = (text: string) => /\S/.test(text);

/**
 * What has to be written for pieces that read `reads` one after another to read `next`: the pieces from `first` up to
 * `last` make way for next.slice(from, to). It stands by itself: EDIT_RUNTIME contains its source.
 */
export function differing(reads: string[], next: string): { first: number; last: number; from: number; to: number } {
  let first = 0, from = 0, last = reads.length, to = next.length;
  while (first < last && next.startsWith(reads[first], from)) from += reads[first++].length;
  while (last > first && to - reads[last - 1].length >= from && next.endsWith(reads[last - 1], to)) to -= reads[--last].length;
  return { first, last, from, to };
}

export type Line = { x: number; y: number; w: number; h: number };
/** What the pointer is on. `run` is null for words that are not in the page's source: a script of the page writes them. */
export type Spot = { run: number | null; siblings: number[]; lines: Line[]; size: number; bold: boolean; href: string | null };

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const within = (v: unknown, min: number, max: number): v is number => typeof v === "number" && v >= min && v <= max;

/** An address the person may open from here, as the page could open it itself; null for any other. */
function address(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 4000) return null;
  try { return /^(https?|mailto|tel):$/.test(new URL(v).protocol) ? v : null; } catch { return null; }
}

/** A line cut to the preview's `width` and `height`; null when nothing of it is in there. */
function lineIn(v: unknown, width: number, height: number): Line | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every((n) => within(n, -1e6, 1e6))) return null;
  const [x, y, w, h] = v as number[];
  const left = Math.max(0, x), top = Math.max(0, y), right = Math.min(width, x + w), bottom = Math.min(height, y + h);
  return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

/** The spot a message is about, by the studio's own list of `texts`; null when it is about nothing. */
export function readSpot(data: unknown, texts: readonly string[], room: { width: number; height: number }): Spot | null {
  if (!record(data) || !Array.isArray(data.runs) || typeof data.shown !== "string" || !Array.isArray(data.lines)) return null;
  const lines = data.lines.slice(0, 200).map((l) => lineIn(l, room.width, room.height)).filter((l) => l !== null);
  if (!lines.length) return null;
  const siblings = data.runs.slice(0, 1000).filter((n): n is number => Number.isInteger(n) && n >= 0 && n < texts.length);
  const same = siblings.filter((n) => texts[n] === data.shown);
  return {
    run: same[within(data.nth, 0, 1000) ? data.nth : 0] ?? null, siblings, lines,
    size: within(data.size, 1, 1000) ? data.size : 16, bold: within(data.weight, 600, 1000), href: address(data.href),
  };
}

/** Which one of the runs beside it that read the same this one is. */
export const nthOf = (texts: readonly string[], siblings: readonly number[], run: number) => siblings.filter((n) => texts[n] === texts[run]).indexOf(run);
