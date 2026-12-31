// Words of a free page changed by hand, on their way to the server: one save after another, what undo takes back, and
// what could not be saved, which is kept until the person has dealt with it. Pure; runs in the browser.
import { msg, type Message } from "@/lib/i18n/errors";
import { collapsed, hasWords, nthOf } from "./text-messages";
import { versionAfter, type Change } from "./version-id";

/** `mark`: htmlMark of what is stored now. */
export type Saved = { ok: true; versionId: string; mark: string } | { ok: false; error: Message };
/** New words for the page the person looks at. */
export type Shown = { run: number; was: string; nth: number; text: string };
/** Structural and per-run hashes from the server's preview, used to tell whether a run stayed the exact same place after another by-hand edit. */
export type LoadedProof = { byHand: boolean; shape: string; raws: string[]; groups: string[] };
/**
 * `was`: what the server had there. `run` counts in `version` and in no other: once somebody else has changed the page,
 * the same number is another place unless `shape`, `raw`, `group` and uniqueness all prove only other runs changed by hand.
 * `before`: htmlMark of `version`.
 * `gone`: it cannot be told where the words belong by now.
 */
export type Unsaved = {
  version: string | null; run: number; siblings: number[]; was: string; text: string; why: Message;
  before?: string; shape?: string; raw?: string; group?: string; unique?: boolean; gone?: boolean;
  /** Runtime-only: failed with page.stale in this tab, and whether it already auto-retried once. */
  live?: boolean; autoRetried?: boolean;
};
type Step = { run: number; siblings: number[]; back: string; text: string };

export class TextEdits {
  /** The version the words are of; null until the preview has told. */
  base: string | null = null;
  /** What the preview shows, and what the server has. They differ while a save is on its way. */
  texts: string[] = [];
  private kept: string[] = [];
  private keptMark = "";
  private keptByHand = false;
  private keptShape = "";
  private keptRaws: string[] = [];
  private keptGroups: string[] = [];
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

  constructor(private readonly io: { save: (c: Change) => Promise<Saved>; show: (s: Shown) => void; changed: () => void; stored: (versionId: string, last: boolean) => void; refused: (why: Message) => void; offline?: () => boolean }, private readonly limitMs: number) {}

  /** The preview shows another version, or the same one again. */
  loaded(version: string, texts: string[], mark: string, proof?: LoadedProof) {
    this.loads++;
    this.steps = [];
    this.base = version;
    this.texts = [...texts];
    this.kept = [...texts];
    this.keptMark = mark;
    this.keptByHand = proof?.byHand ?? false;
    this.keptShape = proof?.shape ?? "";
    this.keptRaws = proof ? [...proof.raws] : [];
    this.keptGroups = proof ? [...proof.groups] : [];
    this.meet();
    this.io.changed();
  }

  own = (version: string | null) => version !== null && (version === this.base || this.past.has(version));
  get canUndo() { return this.steps.length > 0; }

  /** What the box for `run` opens with: the unsaved draft for this exact spot if any, otherwise what the page reads. */
  draftOf(run: number): string {
    const u = this.unsaved.find((u) => !u.gone && u.version === this.base && u.before === this.keptMark && u.run === run && u.was === this.texts[run]);
    return u ? u.text : this.texts[run];
  }

  private isUnique(run: number): boolean {
    const raw = this.keptRaws[run], text = this.kept[run];
    if (!raw || text === undefined) return false;
    let rawCount = 0, textCount = 0;
    for (let i = 0; i < this.keptRaws.length; i++) if (this.keptRaws[i] === raw && ++rawCount > 1) return false;
    for (let i = 0; i < this.kept.length; i++) if (this.kept[i] === text && ++textCount > 1) return false;
    return rawCount === 1 && textCount === 1;
  }

  /** Changes a run. False when nothing would be left of it, which is not saved. */
  change(run: number, siblings: number[], typed: string, autoRetried = false): boolean {
    const text = collapsed(typed), back = this.texts[run];
    if (!hasWords(text)) return false;
    if (back === undefined) return true;
    if (text === back) {
      const before = this.unsaved.length;
      this.unsaved = this.unsaved.filter((u) => u.gone || u.version !== this.base || u.run !== run || u.was !== back);
      if (this.unsaved.length !== before) this.io.changed();
      return true;
    }
    this.steps.push({ run, siblings, back, text });
    this.put(run, siblings, text, autoRetried);
    return true;
  }

  undo() {
    const step = this.steps.pop();
    if (step) this.put(step.run, step.siblings, step.back, false, true);
  }

  /** Tries words again that were not saved. False when it cannot be told where they belong by now. */
  retry(entry: Unsaved): boolean {
    if (this.base === null || entry.version !== this.base || entry.before !== this.keptMark || this.texts[entry.run] !== entry.was) {
      entry.gone = true;
      this.io.changed();
      return false;
    }
    this.drop(entry);
    return this.change(entry.run, entry.siblings, entry.text, entry.autoRetried === true);
  }

  /** Whether `u` can safely move onto the loaded version when its whole-page HTML differs. */
  private canRebase(u: Unsaved): boolean {
    if (!this.keptByHand || !this.keptShape) return false;
    if (typeof u.shape !== "string" || u.shape !== this.keptShape) return false;
    const raw = this.keptRaws[u.run];
    if (!raw || u.raw !== raw || this.texts[u.run] !== u.was) return false;
    const group = this.keptGroups[u.run];
    if (typeof u.group !== "string" || group === undefined || u.group !== group) return false;
    if (u.unique !== true || !this.isUnique(u.run)) return false;
    return true;
  }

  /** Brings the words that are not saved together with the page that was loaded. */
  private meet() {
    if (this.base === null) return;
    const page = this.base;
    // these saves made the page, with this very HTML: they arrived, only the answer did not
    const arrived = this.unsaved.filter((u) => u.version !== null && versionAfter({ base: u.version, run: u.run, was: u.was, text: u.text }, this.keptMark) === page);
    this.unsaved = this.unsaved.filter((u) => !arrived.includes(u));
    for (const u of arrived) this.moveOn(u.version!, page, this.keptMark);
    const auto: Unsaved[] = [];
    for (const u of this.unsaved) {
      if (u.version === null) continue;
      if (u.before === this.keptMark) {
        u.version = page;
        if (this.keptShape) {
          u.shape = this.keptShape;
          u.raw = this.keptRaws[u.run];
          u.group = this.keptGroups[u.run];
          u.unique = this.isUnique(u.run);
        }
      } else if (this.canRebase(u)) {
        u.version = page;
        u.before = this.keptMark;
        u.gone = false;
        if (u.live && !u.autoRetried && u.why.code === "page.stale") {
          u.autoRetried = true;
          auto.push(u);
        }
      } else if (u.live && u.why.code === "page.stale") {
        u.gone = true;
      }
    }
    for (const u of auto) this.retry(u);
  }

  /** A save of ours made `to`, with the HTML of `mark`, out of `from`: every run is where it was. */
  private moveOn(from: string, to: string, mark: string) {
    for (const u of [...this.going, ...this.unsaved]) {
      if (u.version !== from) continue;
      u.version = to;
      u.before = mark;
    }
  }

  private entry(run: number, siblings: number[], was: string, text: string, why: Message, autoRetried = false, noRebase = false): Unsaved {
    const out: Unsaved = { version: this.base, run, siblings, was, text, why, before: this.keptMark };
    if (!noRebase && this.keptShape) {
      out.shape = this.keptShape;
      out.raw = this.keptRaws[run];
      out.group = this.keptGroups[run];
      out.unique = this.isUnique(run);
    }
    if (autoRetried) out.autoRetried = true;
    return out;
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
    const kept = this.unsaved.filter((u) => u.gone || !last.has(key(u)));
    return [...kept, ...[...last.values()].filter((u) => u.text !== u.was)];
  }

  /** Words left behind here earlier. What the page has by now is not brought up again. */
  bringBack(entries: Unsaved[]) {
    this.unsaved = [...entries.map((u) => ({ ...u, live: false })), ...this.unsaved];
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

  private put(run: number, siblings: number[], text: string, autoRetried: boolean, noRebase = false) {
    this.show(run, siblings, text);
    this.waiting++;
    const load = this.loads, entry: Unsaved = this.entry(run, siblings, this.kept[run], text, msg("text.left"), autoRetried, noRebase);
    this.going.push(entry);
    this.queue = this.queue.then(() => this.send(entry, load));
    this.io.changed();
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
        this.keptByHand = true;
        if (this.keptRaws.length) {
          const oldGroup = this.keptGroups[run];
          this.keptRaws[run] = "";
          if (oldGroup) for (let i = 0; i < this.keptGroups.length; i++) if (this.keptGroups[i] === oldGroup) this.keptGroups[i] = "";
        }
        if (answer.versionId !== base) this.past.add(base);
        this.base = answer.versionId;
      }
      // clear any unsaved draft for this same spot, plus at most one `gone` notice whose exact text was just pasted and saved
      const pasted = this.unsaved.find((u) => u.gone && u.text === text);
      this.unsaved = this.unsaved.filter((u) => u !== pasted && (u.gone || u.version !== base || u.run !== run));
      this.moveOn(base, answer.versionId, answer.mark);
      this.saved = true;
      this.io.stored(answer.versionId, !this.waiting);
    } else {
      this.steps = this.steps.filter((s) => s.run !== run);
      this.unsaved = [...this.unsaved.filter((u) => u.version !== entry.version || u.run !== run || u.was !== was), Object.assign(entry, { why: answer.error, live: answer.error.code === "page.stale" })];
      if (here && this.texts[run] === text) this.show(run, siblings, was);
      if (!here) this.meet();
      this.io.refused(answer.error);
    }
    this.io.changed();
  }
}
