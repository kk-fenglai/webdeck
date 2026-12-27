// The text panel's box over the slides' Markdown. The slides are the only copy of their text; what is typed is shown to
// the letter for as long as it says the same as they do. Pure; runs in the browser.
import { slideSpans, splitSlides } from "../../../../packages/deck/src/markdown";
import { applySplice, shiftRange, type Splice } from "../inline-edit";
import { assembleMarkdown, reportSlides } from "./turn";

/**
 * What stands in the box, from the first letter until the person leaves it. A "---" typed there makes a slide at once,
 * and the box goes on standing for all the slides its text makes: `pages`, from `index` on.
 */
export type Typed = {
  index: number;
  text: string;
  pages: string[];
  /** While an input method composes: the text before it began. The slides wait for the end. */
  composing?: string;
};

/** Whether the box still stands for the slides: nothing but the box changed them, and one of them is selected, or there are none yet. */
const stands = (typed: Typed | null, slides: string[], target: number): boolean =>
  !!typed && (typed.pages.length ? target >= typed.index && target < typed.index + typed.pages.length : !slides.length) && typed.pages.every((page, i) => slides[typed.index + i] === page);

/** What stands in the box while slide `target` is selected. */
export const boxNow = (typed: Typed | null, slides: string[], target: number): Typed =>
  typed && stands(typed, slides, target) ? typed : slides.length ? { index: target, text: slides[target], pages: [slides[target]] } : { index: 0, text: "", pages: [] };

/** The box's text while slide `target` is selected. */
export function boxText(typed: Typed | null, slides: string[], target: number): string {
  if (typed?.composing !== undefined) return typed.text;
  return typed && stands(typed, slides, target) ? typed.text : slides[target] ?? "";
}

/** The box now holds `text`: what stands in it, and the Markdown with its slides replaced. An emptied box changes no slide. */
export function typeText(markdown: string, typed: Typed | null, target: number, text: string): { typed: Typed; markdown: string } {
  const slides = reportSlides(markdown);
  // composed before there was any slide, and somebody else's came meanwhile: theirs stay, and this is a slide behind them
  const behind = typed?.composing !== undefined && !typed.pages.length && slides.length > 0;
  const { index, pages } = behind ? { index: slides.length, pages: [] } : boxNow(typed, slides, target);
  if (!splitSlides(text).length) return { typed: { index, text, pages }, markdown };
  const next = behind ? assembleMarkdown(markdown, [slides[index - 1], text], index - 1) : assembleMarkdown(markdown, [text], pages.length ? index : null, pages.length);
  const after = reportSlides(next);
  const made = after.slice(index, index + after.length - slides.length + pages.length);
  const same = made.length === pages.length && made.every((page, i) => page === pages[i]);
  return { typed: { index, text, pages: made }, markdown: same ? markdown : next };
}

export function startComposing(typed: Typed | null, slides: string[], target: number): Typed {
  const now = boxNow(typed, slides, target);
  return { ...now, composing: now.text };
}

/** What stood in the box before the input method began. */
export const beforeComposing = ({ index, pages, composing, text }: Typed): Typed => ({ index, pages, text: composing ?? text });

/** The input method is done and the box holds `text`. When the slide was changed elsewhere meanwhile, what was composed goes into the new text. */
export function endComposing(markdown: string, typed: Typed, target: number, text: string): { typed: Typed; markdown: string } {
  const slides = reportSlides(markdown);
  if (typed.composing === undefined || !typed.pages.length || stands(typed, slides, target)) return typeText(markdown, typed, target, text);
  return typeText(markdown, null, target, carry(typed.composing, text, slides[target]));
}

function change(from: string, to: string): Splice {
  let start = 0;
  while (start < from.length && from[start] === to[start]) start++;
  let tail = 0;
  while (tail < Math.min(from.length, to.length) - start && from.at(-1 - tail) === to.at(-1 - tail)) tail++;
  return { start, end: from.length - tail, text: to.slice(start, to.length - tail) };
}

/** Where the caret goes when the box's text is put back from `from` to `to`: behind what changed. */
export function caretAfter(from: string, to: string): number {
  const { start, text } = change(from, to);
  return start + text.length;
}

/** Makes in `now` the change that made `text` out of `before`; `now` came out of `before` too. */
function carry(before: string, text: string, now: string): string {
  const typed = change(before, text), theirs = change(before, now);
  const end = theirs.start + theirs.text.length;
  const [start, stop] = shiftRange([typed.start, typed.end], theirs) ?? [end, end];
  return applySplice(now, { start, end: stop, text: typed.text });
}

/** Which of the box's slides the caret is in. */
export function caretSlide(typed: Typed, caret: number): number {
  const begun = slideSpans(typed.text).filter((span) => span.start <= caret).length;
  return typed.index + Math.max(Math.min(begun, typed.pages.length), 1) - 1;
}

/** Whether there is no text yet between the caret and the "---", or the end of the box, on both sides of it. */
export const onBlankSlide = (text: string, caret: number): boolean => beginsSlide(text, caret) && /^\s*(?:$|---[ \t]*(?:\n|$))/.test(text.slice(caret));
const beginsSlide = (text: string, caret: number): boolean => /(?:^|\n---[ \t]*\n)\s*$/.test(text.slice(0, caret));

/** The box's text with room for one more slide, and where the caret goes: behind the caret, or at the end when it is not in the box (null) or has no text of its slide before it. */
export function roomForSlide(text: string, caret: number | null): { text: string; caret: number } {
  const at = caret === null || beginsSlide(text, caret) ? text.length : caret;
  if (onBlankSlide(text, at)) return { text, caret: at };
  const before = `${text.slice(0, at).trimEnd()}\n\n---\n\n`;
  return { text: before + text.slice(at).trimStart(), caret: before.length };
}
