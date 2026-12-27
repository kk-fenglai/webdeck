// The one undo of a studio's Markdown, wherever a change is made. It holds the text, so that the text cannot change
// without the record knowing whether that was a step of this person or came from somebody else. Pure; runs in the browser.
import { parseFrontmatter } from "../../../../packages/deck/src/markdown";
import type { Typed } from "./text-box";
import { assembleMarkdown, reportSlides } from "./turn";

export type Way = "undo" | "redo";
/** `typing` goes on with the step before when that was typing in the same place a moment ago; `fresh` begins a step that typing goes on with; `whole` is a step alone. */
export type StepKind = "typing" | "fresh" | "whole";
/** Who put another text in place of what this person had. */
export type By = "ai" | "restore" | "other";
/** `typed`: what stood in the text panel's box, when the step was made there. */
type Step = { text: string; typed: Typed | null };
/** `box`: for a step made in the text panel's box, what stood there before it and what it says now. */
export type Edit = { kind: StepKind; at: number; box?: { before: Typed; now: string } };

const STEP_MS = 1000;
const TYPING = /^(insert(Text|LineBreak|Paragraph|CompositionText|FromComposition)|delete(Content|Word|SoftLine|HardLine)\w*)$/;

/** What a browser's input event makes of a step. `replaced`: something was selected, and the new text took its place. */
export const kindOf = (inputType: string, replaced: boolean): StepKind =>
  !TYPING.test(inputType) ? "whole" : replaced && inputType.startsWith("insert") ? "fresh" : "typing";

export class UndoRecord {
  private constructor(
    readonly text: string,
    private readonly steps: Readonly<Record<Way, readonly Step[]>>,
    /** Who took steps away that would come after the last one there is. */
    private readonly lost: Readonly<Record<Way, By | null>>,
    private readonly typing: { place: number; at: number } | null,
    /** The box from before something was typed that says nothing in the slides yet: an empty line, or all of it gone. */
    private readonly unsaid: Typed | null = null,
  ) {}

  static start(text: string): UndoRecord {
    return new UndoRecord(text, { undo: [], redo: [] }, { undo: null, redo: null }, null);
  }

  /** This person's own step: undo takes it back. */
  ownStep(next: string, { kind, at, box }: Edit): UndoRecord {
    if (next === this.text && !box) return this;
    const { undo } = this.steps, place = box?.before.index ?? changedSlide(this.text, next) ?? -1;
    const goesOn = kind === "typing" && this.typing?.place === place && at - this.typing.at <= STEP_MS;
    if (box && next === this.text) {
      const begun = this.unsaid ?? (goesOn && reportSlides(box.now).length ? null : box.before);
      return new UndoRecord(next, this.steps, this.lost, goesOn ? { place, at } : this.typing, begun?.text === box.now ? null : begun);
    }
    const typed = this.unsaid ?? box?.before ?? null;
    // typed and taken away again: there is nothing to undo
    const idle = goesOn && undo.at(-1)?.text === next;
    return new UndoRecord(next, { undo: idle ? undo.slice(0, -1) : goesOn ? undo : [...undo, { text: this.text, typed }], redo: [] },
      { ...this.lost, redo: null }, kind === "whole" || idle ? null : { place, at });
  }

  /** The text is another one by somebody else's doing. Undo and redo keep that, and go on with this person's steps in the slides it left alone. */
  arrived(next: string, by: By): UndoRecord {
    if (next === this.text) return this;
    const lost = { ...this.lost };
    const bring = (way: Way) => {
      const kept: Step[] = [];
      let was = this.text, now = next, dropped = false;
      // step by step from the newest: between two neighbours there is only the one change
      for (const { text } of [...this.steps[way]].reverse()) {
        const older = rebase(text, was, now);
        if (older.text !== now) kept.unshift({ text: older.text, typed: null });
        else if (!dropped) { lost[way] = older.unsure ? "other" : by; dropped = true; }
        [was, now] = [text, older.text];
      }
      return kept;
    };
    return new UndoRecord(next, { undo: bring("undo"), redo: bring("redo") }, lost, null);
  }

  /** The person left the box, which shows its slide as it is saved again. */
  left(): UndoRecord {
    return this.unsaid ? new UndoRecord(this.text, this.steps, this.lost, null) : this;
  }

  /** One step back or forward; null when there is none. `typed` is what stands in the box now, `slide` where the text changed, null when only the box does. */
  moved(way: Way, typed: Typed | null = null): { record: UndoRecord; typed: Typed | null; slide: number | null; offset: number } | null {
    if (way === "undo" && this.unsaid) return { record: this.left(), typed: this.unsaid, slide: null, offset: 0 };
    const step = this.steps[way].at(-1);
    if (!step) return null;
    const back = way === "undo" ? "redo" : "undo";
    const steps = { [way]: this.steps[way].slice(0, -1), [back]: [...this.steps[back], { text: this.text, typed }] } as Record<Way, Step[]>;
    return { record: new UndoRecord(step.text, steps, this.lost, null), typed: step.typed, ...changedPlace(this.text, step.text) };
  }

  /** Why there is no step that way; null when there is one. */
  none(way: Way): By | "nothing" | null {
    return this.steps[way].length || (way === "undo" && this.unsaid) ? null : this.lost[way] ?? "nothing";
  }
}

/** The slide of `to` that shows what differs, and where in the text that begins. */
export function changedPlace(from: string, to: string): { slide: number; offset: number } {
  let offset = 0;
  while (offset < to.length && to[offset] === from[offset]) offset++;
  return { slide: Math.min(changedSlide(from, to) ?? 0, Math.max(reportSlides(to).length - 1, 0)), offset };
}

/** The first slide that differs; null when only the settings before the slides do. */
function changedSlide(from: string, to: string): number | null {
  const [a, b] = [from, to].map(reportSlides);
  const at = b.findIndex((slide, i) => slide !== a[i]);
  return at >= 0 ? at : a.length > b.length ? b.length : null;
}

/** `[from, to)` of the text in between became `[start, end)` of the other one. */
type Hunk = { from: number; to: number; start: number; end: number };

/** Where somebody else's `other` differs from `base`. A slide counts as the same only where that is certain: it is there once in both, and nothing it was before is now behind it. */
function hunks(base: string[], other: string[]): Hunk[] {
  const once = (all: string[], slide: string) => all.indexOf(slide) === all.lastIndexOf(slide);
  const found = base.flatMap((slide, i) => { const j = other.indexOf(slide); return j >= 0 && once(base, slide) && once(other, slide) ? [[i, j]] : []; });
  const pairs = found.filter(([i, j]) => found.every(([k, l]) => (k - i) * (l - j) >= 0));
  let from = 0, start = 0;
  const out: Hunk[] = [];
  for (const [to, end] of [...pairs, [base.length, other.length]]) {
    if (to > from || end > start) out.push({ from, to, start, end });
    [from, start] = [to + 1, end + 1];
  }
  return out;
}

/** Where a text of this person differs from their next one. One step changes one place, so the slides on both sides of it are the same ones. */
function ownHunks(base: string[], other: string[]): Hunk[] {
  const most = Math.min(base.length, other.length);
  let start = 0, tail = 0;
  while (start < most && base[start] === other[start]) start++;
  while (tail < most - start && base.at(-1 - tail) === other.at(-1 - tail)) tail++;
  const [to, end] = [base.length - tail, other.length - tail];
  return to > start || end > start ? [{ from: start, to, start, end }] : [];
}

/** Whether both are about the same slides, or put slides in the same place. */
const meet = (a: Hunk, b: Hunk) => (a.from < b.to && b.from < a.to) || (a.from === b.from && a.to === b.to);

const frontOf = (markdown: string) => markdown.slice(0, markdown.length - parseFrontmatter(markdown).body.length);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * `older` is a text of this person, `was` their next one when `now` took its place. Gives `older` with
 * everything in it that made `now` out of `was`. What both changed stays as it is in `now`. `unsure`: something did
 * because it cannot be told which slide is which.
 */
function rebase(older: string, was: string, now: string): { text: string; unsure: boolean } {
  if (now === was) return { text: older, unsure: false };
  const [o, w, n] = [older, was, now].map(reportSlides);
  const theirs = hunks(w, n), mine = ownHunks(w, o);
  const against = (m: Hunk) => theirs.filter((t) => meet(m, t));
  const unsure = mine.some((m) => against(m).some((t) => w.slice(t.from, t.to).some((slide) => n.includes(slide))));
  const both = [...theirs.map((h) => ({ ...h, of: n })), ...mine.filter((m) => !against(m).length).map((h) => ({ ...h, of: o }))]
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const slides: string[] = [];
  let at = 0;
  for (const h of both) {
    slides.push(...w.slice(at, h.from), ...h.of.slice(h.start, h.end));
    at = h.to;
  }
  slides.push(...w.slice(at));

  const front = frontOf(now) !== frontOf(was) ? frontOf(now) : frontOf(older);
  if (!slides.length || (same(slides, n) && front === frontOf(now))) return { text: now, unsure };
  const text = front + assembleMarkdown("", slides, null);
  // an unclosed code block in one slide can swallow the next
  return same(reportSlides(text), slides) && frontOf(text) === front ? { text, unsure } : { text: now, unsure: true };
}
