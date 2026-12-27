// The text panel's box over the slides' Markdown. The slides are the only copy of their text; what is typed is shown to
// the letter for as long as it says the same as they do. Pure; runs in the browser.
import { slideSpans, splitSlides } from "../../../../packages/deck/src/markdown";
import { change } from "../inline-edit";
import { assembleMarkdown, reportSlides } from "./turn";

/**
 * What stands in the box, from the first letter until the person leaves it. A "---" typed there makes a slide at once,
 * and the box goes on standing for all the slides its text makes: `pages`, from `index` on.
 */
export type Typed = {
  index: number;
  text: string;
  pages: string[];
  /** While an input method composes: the box's text and all the slides before it began. The slides wait for the end. */
  composing?: { text: string; over: string };
};

type Composing = Typed & Required<Pick<Typed, "composing">>;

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
  const { index, pages } = boxNow(typed, slides, target);
  if (!splitSlides(text).length) return { typed: { index, text, pages }, markdown };
  const next = assembleMarkdown(markdown, [text], pages.length ? index : null, pages.length);
  const after = reportSlides(next);
  const made = after.slice(index, index + after.length - slides.length + pages.length);
  const same = made.length === pages.length && made.every((page, i) => page === pages[i]);
  return { typed: { index, text, pages: made }, markdown: same ? markdown : next };
}

export function startComposing(markdown: string, typed: Typed | null, target: number): Composing {
  const now = boxNow(typed, reportSlides(markdown), target);
  return { ...now, composing: { text: now.text, over: markdown } };
}

/** What stood in the box before the input method began. */
export const beforeComposing = ({ index, pages, composing, text }: Typed): Typed => ({ index, pages, text: composing?.text ?? text });

/** The input method is done and the box holds `text`. `over`: what the Markdown was made from, which are the slides the person saw as they began, whatever has come since. */
export function endComposing({ index, pages, composing }: Composing, text: string): { typed: Typed; markdown: string; over: string } {
  const { over } = composing;
  return { ...typeText(over, { index, pages, text: composing.text }, index, text), over };
}

/** Where the caret goes when the box's text is put back from `from` to `to`: behind what changed. */
export function caretAfter(from: string, to: string): number {
  const { start, text } = change(from, to);
  return start + text.length;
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
