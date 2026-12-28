// Words of a free page changed by hand, on their way to the server: one save after another, what undo takes back, and
// what could not be saved, which is kept until the person has dealt with it. Pure; runs in the browser.
import { msg, type Message } from "@/lib/i18n/errors";
import { collapsed, nthOf } from "./text-messages";

export type Change = { base: string; run: number; was: string; text: string };
export type Saved = { ok: true; versionId: string } | { ok: false; error: Message };
/** New words for the page the person looks at. */
export type Shown = { run: number; was: string; nth: number; text: string };
/** `was`: what the server had there. */
export type Unsaved = { run: number; siblings: number[]; was: string; text: string; why: Message };
type Step = { run: number; siblings: number[]; back: string; text: string };

export class TextEdits {
  /** The version the words are of; null until the preview has told. */
  base: string | null = null;
  /** What the preview shows, and what the server has. They differ while a save is on its way. */
  texts: string[] = [];
  private kept: string[] = [];
  private steps: Step[] = [];
  private queue: Promise<void> = Promise.resolve();
  /** Versions that own saves took the place of: older news of the page can still name them. */
  private past = new Set<string>();
  private loads = 0;
  unsaved: Unsaved[] = [];
  waiting = 0;
  /** Something was saved since the page was loaded. */
  saved = false;

  constructor(private readonly io: { save: (c: Change) => Promise<Saved>; show: (s: Shown) => void; changed: () => void; stored: (versionId: string, last: boolean) => void; refused: (why: Message) => void }) {}

  /** The preview shows another version, or the same one again. */
  loaded(version: string, texts: string[]) {
    this.loads++;
    this.steps = [];
    this.base = version;
    this.texts = [...texts];
    this.kept = [...texts];
    // a save whose answer never came may have arrived all the same
    this.unsaved = this.unsaved.filter((u) => texts[u.run] !== u.text);
    this.io.changed();
  }

  own = (version: string | null) => version !== null && (version === this.base || this.past.has(version));
  get canUndo() { return this.steps.length > 0; }

  /** Changes a run. False when nothing would be left of it, which is not saved. */
  change(run: number, siblings: number[], typed: string): boolean {
    const text = collapsed(typed), back = this.texts[run];
    if (!text) return false;
    if (back === undefined || text === back) return true;
    this.steps.push({ run, siblings, back, text });
    this.put(run, siblings, text);
    return true;
  }

  undo() {
    const step = this.steps.pop();
    if (step) this.put(step.run, step.siblings, step.back);
  }

  /** Tries words again that were not saved. False when it cannot be told where they belong by now. */
  retry(entry: Unsaved): boolean {
    const only = this.texts.indexOf(entry.was);
    const run = this.texts[entry.run] === entry.was ? entry.run : only >= 0 && only === this.texts.lastIndexOf(entry.was) ? only : null;
    if (run === null) return false;
    this.drop(entry);
    return this.change(run, run === entry.run ? entry.siblings : [run], entry.text);
  }

  drop(entry: Unsaved) {
    this.unsaved = this.unsaved.filter((u) => u !== entry);
    this.io.changed();
  }

  /** Keeps words that are not to be saved now. */
  keep(run: number, siblings: number[], typed: string, why: Message) {
    const text = collapsed(typed);
    if (text && text !== this.texts[run]) this.unsaved = [...this.unsaved, { run, siblings, was: this.texts[run], text, why }];
    this.io.changed();
  }

  /** Resolves when nothing is on its way any more. */
  async settled() {
    while (this.waiting) await this.queue;
  }

  private show(run: number, siblings: number[], text: string) {
    this.io.show({ run, was: this.texts[run], nth: Math.max(0, nthOf(this.texts, siblings, run)), text });
    this.texts[run] = text;
  }

  private put(run: number, siblings: number[], text: string) {
    this.show(run, siblings, text);
    this.waiting++;
    const load = this.loads;
    this.queue = this.queue.then(() => this.send(run, siblings, text, load));
    this.io.changed();
  }

  private async send(run: number, siblings: number[], text: string, load: number) {
    const base = this.base!, was = this.kept[run];
    // typed and taken back again before its turn came
    const answer: Saved = load !== this.loads ? { ok: false, error: msg("text.changed") }
      : was === text ? { ok: true, versionId: base }
      : await this.io.save({ base, run, was, text }).catch((): Saved => ({ ok: false, error: msg("text.save") }));
    this.waiting--;
    const here = load === this.loads;
    if (answer.ok) {
      if (here) {
        this.kept[run] = text;
        if (answer.versionId !== base) this.past.add(base);
        this.base = answer.versionId;
      }
      this.saved = true;
      this.io.stored(answer.versionId, !this.waiting);
    } else {
      this.steps = this.steps.filter((s) => s.run !== run);
      this.unsaved = [...this.unsaved.filter((u) => u.run !== run || u.was !== was), { run, siblings, was, text, why: answer.error }];
      if (here && this.texts[run] === text) this.show(run, siblings, was);
      this.io.refused(answer.error);
    }
    this.io.changed();
  }
}
