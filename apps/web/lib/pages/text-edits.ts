// Words of a free page changed by hand, on their way to the server: one save after another, what undo takes back, and
// what could not be saved, which is kept until the person has dealt with it. Pure; runs in the browser.
import { msg, type Message } from "@/lib/i18n/errors";
import { collapsed, hasWords, nthOf } from "./text-messages";
import { versionAfter, type Change } from "./version-id";

/** `mark`: htmlMark of what is stored now. */
export type Saved = { ok: true; versionId: string; mark: string } | { ok: false; error: Message };
/** New words for the page the person looks at. */
export type Shown = { run: number; was: string; nth: number; text: string };
/**
 * `id`: stable identifier for this single unsaved draft entry.
 * `was`: what the server had there. `run` counts in `version` and in no other: once the page HTML has changed,
 * the same number is another place and the words are kept for copying instead of written back.
 * `before`: htmlMark of `version`.
 * `gone`: it cannot be told where the words belong by now.
 */
export type Unsaved = {
  id: string;
  version: string | null; run: number; siblings: number[]; was: string; text: string; why: Message;
  before?: string; gone?: boolean;
};
export const newDraftId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
type Step = { run: number; siblings: number[]; back: string; text: string };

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
  /** Unsaved entries the person explicitly clicked Copy on in this page. */
  private copied = new Set<string>();
  unsaved: Unsaved[] = [];
  waiting = 0;
  /** Something was saved since the page was loaded. */
  saved = false;

  constructor(private readonly io: { save: (c: Change) => Promise<Saved>; show: (s: Shown) => void; changed: () => boolean | void; stored: (versionId: string, last: boolean) => void; refused: (why: Message) => void; resolved?: (entry: Unsaved) => void; offline?: () => boolean }, private readonly limitMs: number) {}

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

  /** The active unsaved draft for this exact spot, if any. */
  draftEntry(run: number): Unsaved | undefined {
    return this.unsaved.find((u) => !u.gone && u.version === this.base && u.before === this.keptMark && u.run === run && u.was === this.texts[run]);
  }

  /** What the box for `run` opens with: the unsaved draft for this exact spot if any, otherwise what the page reads. */
  draftOf(run: number): string {
    const u = this.draftEntry(run);
    return u ? u.text : this.texts[run];
  }

  /** Changes a run. Returns the created/updated draft id, `true` when reverted/no-op, or `false` when nothing would be left of it. */
  change(run: number, siblings: number[], typed: string, draftId?: string): string | boolean {
    const text = collapsed(typed), back = this.texts[run];
    if (!hasWords(text)) return false;
    if (back === undefined) return true;
    const prev = draftId !== undefined ? this.unsaved.find((u) => u.id === draftId) : undefined;
    if (text === back) {
      const removed = prev ?? (draftId === undefined ? this.draftEntry(run) : undefined);
      if (removed) {
        this.unsaved = this.unsaved.filter((u) => u.id !== removed.id);
        this.copied.delete(removed.id);
        this.io.resolved?.(removed);
        this.io.changed();
      }
      return true;
    }
    this.steps.push({ run, siblings, back, text });
    if (prev && prev.text !== text) {
      const nextId = newDraftId();
      const ok = this.put(run, siblings, text, nextId);
      if (ok) {
        this.unsaved = this.unsaved.filter((u) => u.id !== prev.id);
        this.copied.delete(prev.id);
        this.io.resolved?.(prev);
        this.io.changed();
      }
      return nextId;
    }
    const nextId = draftId ?? newDraftId();
    this.put(run, siblings, text, nextId);
    return nextId;
  }

  undo() {
    const step = this.steps.pop();
    if (step) this.put(step.run, step.siblings, step.back);
  }

  /** Tries words again that were not saved. False when it cannot be told where they belong by now, or another save on this spot is already in flight. */
  retry(entry: Unsaved): boolean {
    if (entry.gone || this.base === null || entry.version !== this.base || entry.before !== this.keptMark || this.kept[entry.run] !== entry.was) {
      entry.gone = true;
      this.io.changed();
      return false;
    }
    if (this.texts[entry.run] !== entry.was || this.going.some((u) => u.run === entry.run)) {
      return false;
    }
    this.unsaved = this.unsaved.filter((u) => u.id !== entry.id);
    return this.change(entry.run, entry.siblings, entry.text, entry.id) !== false;
  }

  /** Brings the words that are not saved together with the page that was loaded. */
  private meet() {
    if (this.base === null) return;
    const page = this.base;
    // these saves made the page, with this very HTML: they arrived, only the answer did not
    const arrived = this.unsaved.filter((u) => u.version !== null && versionAfter({ base: u.version, run: u.run, was: u.was, text: u.text }, this.keptMark) === page);
    this.unsaved = this.unsaved.filter((u) => !arrived.includes(u));
    for (const u of arrived) {
      this.moveOn(u.version!, page, this.keptMark);
      this.io.resolved?.(u);
    }
    for (const u of this.unsaved) {
      if (u.gone) continue;
      if (u.version !== null && u.before === this.keptMark && this.texts[u.run] === u.was) u.version = page;
      else u.gone = true;
    }
  }

  /** A save of ours made `to`, with the HTML of `mark`, out of `from`: every run whose text did not change stays retryable; runs whose text changed become `gone`. */
  private moveOn(from: string, to: string, mark: string, checkKept = true) {
    for (const u of [...this.going, ...this.unsaved]) {
      if (u.gone || u.version !== from) continue;
      if (checkKept && this.kept[u.run] !== u.was) {
        u.gone = true;
        continue;
      }
      u.version = to;
      u.before = mark;
    }
  }

  private entry(run: number, siblings: number[], was: string, text: string, why: Message, id = newDraftId()): Unsaved {
    return { id, version: this.base, run, siblings, was, text, why, before: this.keptMark };
  }

  drop(entry: Unsaved) {
    this.unsaved = this.unsaved.filter((u) => u.id !== entry.id);
    this.copied.delete(entry.id);
    this.io.resolved?.(entry);
    this.io.changed();
  }

  /** Remembers that the person clicked Copy on this unsaved entry on this page. */
  markCopied(entry: Unsaved) {
    this.copied.add(entry.id);
  }

  /** All the server does not have as far as is known here: refused words, and of each run on its way or in the `box` what was typed last. */
  left(box?: { run: number; siblings: number[]; typed: string; draftId?: string }): Unsaved[] {
    const going = new Map<string, Unsaved>(), goingIds = new Set<string>();
    const spotKey = (u: { version: string | null; run: number }) => `${u.run} ${u.version}`;
    for (const u of this.going) {
      goingIds.add(u.id);
      going.delete(spotKey(u));
      going.set(spotKey(u), u);
    }
    const text = box ? collapsed(box.typed) : "";
    const boxText = box && hasWords(text) && text !== this.texts[box.run] ? text : null;
    const boxId = box ? (box.draftId ?? this.draftEntry(box.run)?.id ?? newDraftId()) : null;
    if (box && boxText !== null) {
      const k = spotKey({ version: this.base, run: box.run });
      const prevGoing = going.get(k);
      going.delete(k);
      going.set(k, this.entry(box.run, box.siblings, prevGoing?.was ?? this.texts[box.run], boxText, msg("text.left"), boxId!));
    }
    const kept = this.unsaved.filter((u) => u.id !== boxId && !goingIds.has(u.id));
    return [...kept, ...[...going.values()].filter((u) => u.text !== u.was)];
  }

  /** Words left behind here earlier. What the page has by now is not brought up again. */
  bringBack(entries: (Omit<Unsaved, "id"> & { id?: string })[]) {
    const have = new Set([...this.unsaved, ...this.going].map((u) => u.id));
    const fresh: Unsaved[] = [];
    for (const u of entries) {
      const id = u.id || newDraftId();
      if (have.has(id)) continue;
      have.add(id);
      fresh.push({ ...u, id });
    }
    this.unsaved = [...fresh, ...this.unsaved];
    this.meet();
    this.io.changed();
  }

  /** Keeps words that are not to be saved now. */
  keep(run: number, siblings: number[], typed: string, why: Message, draftId?: string) {
    const text = collapsed(typed);
    if (hasWords(text) && text !== this.texts[run]) {
      const prev = draftId !== undefined ? this.unsaved.find((u) => u.id === draftId) : undefined;
      if (prev && prev.text !== text) {
        const fresh = this.entry(run, siblings, this.texts[run], text, why, newDraftId());
        this.unsaved = [...this.unsaved, fresh];
        const ok = this.io.changed() !== false;
        if (ok) {
          this.unsaved = this.unsaved.filter((u) => u.id !== prev.id);
          this.copied.delete(prev.id);
          this.io.resolved?.(prev);
          this.io.changed();
        }
        return;
      }
      const id = draftId ?? newDraftId();
      this.unsaved = [...this.unsaved.filter((u) => u.id !== id), this.entry(run, siblings, this.texts[run], text, why, id)];
    }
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

  private put(run: number, siblings: number[], text: string, draftId?: string): boolean {
    this.show(run, siblings, text);
    this.waiting++;
    const load = this.loads, entry: Unsaved = this.entry(run, siblings, this.kept[run], text, msg("text.left"), draftId);
    this.going.push(entry);
    this.queue = this.queue.then(() => this.send(entry, load));
    return this.io.changed() !== false;
  }

  /** Saves the words, or gives up when no answer has come for too long: nobody can wait for that for ever. */
  private async ask(entry: Unsaved, base: string): Promise<Saved> {
    const { run, was, text } = entry;
    const err = () => msg(this.io.offline?.() ? "text.offline" : "text.save");
    const answer = this.io.save({ base, run, was, text }).catch((): Saved => ({ ok: false, error: err() }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), this.limitMs); });
    const first = await Promise.race([answer, late]);
    clearTimeout(timer);
    if (first) return first;
    const failed = err();
    this.lapsed = this.going.filter((u) => u !== entry);
    // it may still arrive: then the studio has to look what the page reads
    void answer.then((a) => { if (a.ok) this.io.refused(failed); });
    return { ok: false, error: failed };
  }

  private async send(entry: Unsaved, load: number) {
    const base = this.base!, { run, siblings, was, text } = entry;
    // typed and taken back again before its turn came
    const answer: Saved = load !== this.loads ? { ok: false, error: msg("text.changed") }
      : this.lapsed.includes(entry) ? { ok: false, error: msg(this.io.offline?.() ? "text.offline" : "text.save") }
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
      // clear only the entry that was saved, plus at most one `gone` notice the person explicitly copied on this page and then saved
      const pasted = this.unsaved.find((u) => u.id !== entry.id && u.gone && this.copied.has(u.id) && u.text === text);
      this.unsaved = this.unsaved.filter((u) => u.id !== entry.id && u !== pasted);
      this.copied.delete(entry.id);
      this.io.resolved?.(entry);
      if (pasted) {
        this.copied.delete(pasted.id);
        this.io.resolved?.(pasted);
      }
      this.moveOn(base, answer.versionId, answer.mark, here);
      this.saved = true;
      this.io.stored(answer.versionId, !this.waiting);
    } else {
      this.steps = this.steps.filter((s) => s.run !== run);
      this.unsaved = [...this.unsaved.filter((u) => u.id !== entry.id), Object.assign(entry, { why: answer.error })];
      if (here && this.texts[run] === text) this.show(run, siblings, was);
      if (!here) this.meet();
      this.io.refused(answer.error);
    }
    this.io.changed();
  }
}
