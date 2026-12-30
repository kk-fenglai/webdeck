// Words of a free page changed by hand, on their way to the server: one save after another, what undo takes back, and
// what could not be saved, which is kept until the person has dealt with it. Pure; runs in the browser.
import { msg, type Message } from "@/lib/i18n/errors";
import { collapsed, hasWords, nthOf } from "./text-messages";

/** `id`: the version that this save is to make. */
export type Change = { id: string; base: string; run: number; was: string; text: string };
/** `mark`: htmlMark of what is stored now. */
export type Saved = { ok: true; versionId: string; mark: string } | { ok: false; error: Message };
/** New words for the page the person looks at. */
export type Shown = { run: number; was: string; nth: number; text: string };
/**
 * `was`: what the server had there. `run` counts in `version` and in no other: once somebody else has changed the page,
 * the same number is another place. `makes`: the version this save makes, by which it is known again when its answer never came.
 * `before`: htmlMark of `version`. Only a page with the very same HTML can reuse the index across versions: the same words
 * one after another can stand in other rows, or with other spaces.
 * `gone`: it was tried, and it cannot be told where the words belong by now.
 */
export type Unsaved = { version: string | null; run: number; siblings: number[]; was: string; text: string; why: Message; before?: string; makes?: string; gone?: boolean };
type Step = { run: number; siblings: number[]; back: string; text: string };

/** An id for a version. crypto.randomUUID is missing where the site is opened without https. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

export class TextEdits {
  /** The version the words are of; null until the preview has told. */
  base: string | null = null;
  /** What the preview shows, and what the server has. They differ while a save is on its way. */
  texts: string[] = [];
  private kept: string[] = [];
  private keptMark = "";
  private steps: Step[] = [];
  /** Saves whose answer has not come, in their order. */
  private going: Unsaved[] = [];
  private queue: Promise<void> = Promise.resolve();
  /** Versions that own saves took the place of: older news of the page can still name them. */
  private past = new Set<string>();
  private loads = 0;
  /** Saves that waited for one without an answer: they are not sent any more. */
  private lapsed: Unsaved[] = [];
  unsaved: Unsaved[] = [];
  waiting = 0;
  /** Something was saved since the page was loaded. */
  saved = false;

  constructor(private readonly io: { save: (c: Change) => Promise<Saved>; show: (s: Shown) => void; changed: () => void; stored: (versionId: string, last: boolean) => void; refused: (why: Message) => void }, private readonly limitMs: number) {}

  /** The preview shows another version, or the same one again. */
  loaded(version: string, texts: string[], mark: string) {
    this.loads++;
    this.steps = [];
    this.base = version;
    this.texts = [...texts];
    this.kept = [...texts];
    this.keptMark = mark;
    this.meet();
    this.io.changed();
  }

  own = (version: string | null) => version !== null && (version === this.base || this.past.has(version));
  get canUndo() { return this.steps.length > 0; }

  /** Changes a run. False when nothing would be left of it, which is not saved. `makes`: the version an earlier try may have made. */
  change(run: number, siblings: number[], typed: string, makes?: string): boolean {
    const text = collapsed(typed), back = this.texts[run];
    if (!hasWords(text)) return false;
    if (back === undefined || text === back) return true;
    this.steps.push({ run, siblings, back, text });
    this.put(run, siblings, text, makes);
    return true;
  }

  undo() {
    const step = this.steps.pop();
    if (step) this.put(step.run, step.siblings, step.back);
  }

  /** Tries words again that were not saved. False when it cannot be told where they belong by now. */
  retry(entry: Unsaved): boolean {
    if (this.base === null || entry.version !== this.base || this.texts[entry.run] !== entry.was) {
      entry.gone = true;
      this.io.changed();
      return false;
    }
    this.drop(entry);
    return this.change(entry.run, entry.siblings, entry.text, entry.makes);
  }

  /** Brings the words that are not saved together with the page that was loaded. */
  private meet() {
    if (this.base === null) return;
    const page = this.base;
    // this save made the page: it arrived, only its answer did not
    for (const u of this.unsaved) if (u.makes === page && u.version !== null) this.moveOn(u.version, page, this.keptMark);
    this.unsaved = this.unsaved.filter((u) => u.makes !== page);
    for (const u of this.unsaved) if (u.version !== null && u.before === this.keptMark) u.version = page;
  }

  /** A save of ours made `to`, with the HTML of `mark`, out of `from`: every run is where it was. */
  private moveOn(from: string, to: string, mark: string) {
    for (const u of [...this.going, ...this.unsaved]) {
      if (u.version !== from) continue;
      u.version = to;
      u.before = mark;
    }
  }

  private entry(run: number, siblings: number[], was: string, text: string, why: Message): Unsaved {
    return { version: this.base, run, siblings, was, text, why, before: this.keptMark };
  }

  drop(entry: Unsaved) {
    this.unsaved = this.unsaved.filter((u) => u !== entry);
    this.io.changed();
  }

  /** All the server does not have as far as is known here: refused words, and of each run on its way or in the `box` what was typed last. */
  left(box?: { run: number; siblings: number[]; typed: string }): Unsaved[] {
    const last = new Map<string, Unsaved>(), key = (u: { version: string | null; run: number }) => `${u.run} ${u.version}`;
    const add = (u: Unsaved) => { last.delete(key(u)); last.set(key(u), u); };
    this.going.forEach(add);
    const text = box ? collapsed(box.typed) : "";
    if (box && hasWords(text) && text !== this.texts[box.run]) add(this.entry(box.run, box.siblings, last.get(key({ version: this.base, run: box.run }))?.was ?? this.texts[box.run], text, msg("text.left")));
    return [...this.unsaved, ...[...last.values()].filter((u) => u.text !== u.was)];
  }

  /** Words left behind here earlier. What the page has by now is not brought up again. */
  bringBack(entries: Unsaved[]) {
    this.unsaved = [...entries, ...this.unsaved];
    this.meet();
    this.io.changed();
  }

  /** Keeps words that are not to be saved now. */
  keep(run: number, siblings: number[], typed: string, why: Message) {
    const text = collapsed(typed);
    if (hasWords(text) && text !== this.texts[run]) this.unsaved = [...this.unsaved, this.entry(run, siblings, this.texts[run], text, why)];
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

  private put(run: number, siblings: number[], text: string, makes?: string) {
    this.show(run, siblings, text);
    this.waiting++;
    const load = this.loads, entry: Unsaved = { ...this.entry(run, siblings, this.kept[run], text, msg("text.left")), makes };
    this.going.push(entry);
    this.queue = this.queue.then(() => this.send(entry, load));
    this.io.changed();
  }

  /** Saves the words, or gives up when no answer has come for too long: nobody can wait for that for ever. */
  private async ask(entry: Unsaved, base: string): Promise<Saved> {
    const { run, was, text } = entry, none: Saved = { ok: false, error: msg("text.save") };
    const id = entry.makes ??= newId();
    this.io.changed();
    const answer = this.io.save({ id, base, run, was, text }).catch(() => none);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), this.limitMs); });
    const first = await Promise.race([answer, late]);
    clearTimeout(timer);
    if (first) return first;
    this.lapsed = this.going.filter((u) => u !== entry);
    // it may still arrive: then the studio has to look what the page reads
    void answer.then((a) => { if (a.ok) this.io.refused(none.error); });
    return none;
  }

  private async send(entry: Unsaved, load: number) {
    const base = this.base!, { run, siblings, was, text } = entry;
    // typed and taken back again before its turn came
    const answer: Saved = load !== this.loads ? { ok: false, error: msg("text.changed") }
      : this.lapsed.includes(entry) ? { ok: false, error: msg("text.save") }
      : was === text ? { ok: true, versionId: base, mark: this.keptMark }
      : await this.ask(entry, base);
    this.waiting--;
    this.going.shift();
    const here = load === this.loads;
    if (answer.ok) {
      // the next save of the same words is made over these
      for (const next of this.going) if (next.run === run) next.was = text;
      if (here) {
        this.kept[run] = text;
        this.keptMark = answer.mark;
        if (answer.versionId !== base) this.past.add(base);
        this.base = answer.versionId;
      }
      this.moveOn(base, answer.versionId, answer.mark);
      this.saved = true;
      this.io.stored(answer.versionId, !this.waiting);
    } else {
      this.steps = this.steps.filter((s) => s.run !== run);
      this.unsaved = [...this.unsaved.filter((u) => u.version !== entry.version || u.run !== run || u.was !== was), Object.assign(entry, { why: answer.error })];
      if (here && this.texts[run] === text) this.show(run, siblings, was);
      if (!here) this.meet();
      this.io.refused(answer.error);
    }
    this.io.changed();
  }
}
