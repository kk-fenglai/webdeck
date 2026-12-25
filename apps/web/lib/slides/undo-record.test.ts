import test from "node:test";
import assert from "node:assert/strict";
import { boxNow, typeText } from "./text-box";
import { removeSlide, reportSlides } from "./turn";
import { kindOf, UndoRecord, type By, type StepKind, type Way } from "./undo-record";

const deck = (...slides: string[]) => `${slides.join("\n\n---\n\n")}\n`;
const [A, B, C] = ["# A", "# B", "# C"];

/** Somebody at a record, with a clock of their own. */
class Person {
  now = 0;
  record: UndoRecord;
  constructor(...slides: string[]) { this.record = UndoRecord.start(deck(...slides)); }
  get slides() { return reportSlides(this.record.text); }
  edits(slides: string[], kind: StepKind = "whole") { this.record = this.record.ownStep(deck(...slides), { kind, at: this.now }); return this; }
  waits(ms = 2000) { this.now += ms; return this; }
  gets(slides: string[], by: By = "ai") { this.record = this.record.arrived(deck(...slides), by); return this; }
  goes(way: Way) { this.record = this.record.moved(way)?.record ?? this.record; return this.slides; }
  all(way: Way) { const seen: string[][] = []; while (!this.record.none(way)) seen.push(this.goes(way)); return seen; }
}

test("typing without a stop is one step, in one slide; a stop, another slide, a selection replaced and a paste each begin one", () => {
  const p = new Person("", B).edits(["a", B], "typing").edits(["ab", B], "typing").waits().edits(["abc", B], "typing").edits(["abc", "# B!"], "typing");
  p.edits(["abc", "x"], "fresh").edits(["abc", "xy"], "typing").edits(["abc", "pasted"]).edits(["abc", "pasted!"], "typing");
  assert.deepEqual(p.all("undo"), [["abc", "pasted"], ["abc", "xy"], ["abc", "# B!"], ["abc", B], ["ab", B], [B]]);
  assert.deepEqual(p.all("redo").at(-1), ["abc", "pasted!"]);
});

test("what the browser calls an input", () => {
  for (const [type, replaced, kind] of [["insertText", false, "typing"], ["insertText", true, "fresh"], ["insertCompositionText", false, "typing"], ["insertLineBreak", false, "typing"], ["deleteContentBackward", true, "typing"], ["deleteWordBackward", false, "typing"],
    ["insertFromPaste", true, "whole"], ["insertFromDrop", false, "whole"], ["deleteByCut", true, "whole"], ["insertReplacementText", true, "whole"], ["", false, "whole"]] as const) assert.equal(kindOf(type, replaced), kind, type);
});

test("typed and taken away again leaves no step that does nothing", () => {
  const p = new Person(A).edits(["# A!"], "typing").edits([A], "typing");
  assert.equal(p.record.none("undo"), "nothing");
  p.edits(["# A?"], "typing");
  assert.deepEqual(p.all("undo"), [[A]]);
});

test("a step in the text box says what stood in it, and where the text changed", () => {
  const start = UndoRecord.start(deck(A, B));
  const typed = typeText(start.text, null, 1, "# B  ");
  const next = typeText(start.text, typed.typed, 1, "# B  \n\n---\n\n# New");
  const back = start.ownStep(next.markdown, { box: { before: typed.typed, now: next.typed.text }, kind: "whole", at: 0 }).moved("undo", next.typed)!;
  assert.deepEqual([back.record.text, back.typed?.text, back.slide], [start.text, "# B  ", 1]);
  assert.equal(back.record.moved("redo")!.typed?.text, "# B  \n\n---\n\n# New");
});

test("what the box holds and the slides do not say yet, an empty line or nothing at all, goes with the next step, and undo takes it back alone", () => {
  let record = UndoRecord.start(deck(A, B)), typed = boxNow(null, [A, B], 0);
  const types = (text: string, at: number, kind: StepKind = "typing") => { const next = typeText(record.text, typed, 0, text); record = record.ownStep(next.markdown, { kind, at, box: { before: typed, now: text } }); typed = next.typed; };
  const back = () => { const step = record.moved("undo", typed)!; [record, typed] = [step.record, step.typed!]; return typed.text; };
  types("# Ab", 0); types("# Ab ", 500);
  types("# Ab \n", 3000); types("# Ab \n\n", 6000); types("# Ab \n\nc", 6100);
  assert.equal(back(), "# Ab ");
  types("# Ab \n", 9000);
  assert.equal(back(), "# Ab ", "the line alone");
  types("# Ab", 12000); types("# Ab ", 12100);
  assert.equal(back(), A, "typed and taken away again is nothing to undo");
  assert.equal(record.none("undo"), "nothing");
  types("# Ab", 20000); types("", 20100);
  assert.equal(back(), "# Ab");
  types("", 30000);
  record = record.left();
  assert.equal(back(), A, "left empty, the box shows its slide again");
});

test("a slide taken out comes back where it was, and the step says where", () => {
  const p = new Person(A, B, C).edits([A, C]);
  assert.equal(p.record.moved("undo")!.slide, 1);
  assert.equal(p.record.moved("undo")!.offset, deck(A, "# ").length - 1);
  assert.deepEqual(p.goes("undo"), [A, B, C]);
  assert.equal(new Person(A, B).edits([A]).record.moved("undo")!.slide, 1);
  assert.equal(new Person(A).edits([A, B]).record.moved("undo")!.slide, 0, "the slide that is left");
});

/** What the person did, what somebody else made of it, and what every undo gives then. */
const CASES: Record<string, { did: string[][]; got: string[]; undo: string[][]; why: By | "nothing" }> = {
  "another slide": { did: [["# A1", B, C]], got: ["# A1", "# X", C], undo: [[A, "# X", C]], why: "nothing" },
  "the same slide": { did: [["# A1", B, C]], got: ["# X", B, C], undo: [], why: "ai" },
  "one of two slides next to each other": { did: [["# A1", B, C], ["# A1", "# B1", C]], got: ["# A1", "# X", C], undo: [[A, "# X", C]], why: "ai" },
  "the slide of the step in the middle": { did: [["# A1", B, C], ["# A1", "# B1", C], ["# A1", "# B1", "# C1"]], got: ["# A1", "# X", "# C1"], undo: [["# A1", "# X", C], [A, "# X", C]], why: "ai" },
  "every slide": { did: [["# A1", B, C]], got: ["# X", "# Y"], undo: [], why: "ai" },
  "a slide more at the end": { did: [["# A1", B, C]], got: ["# A1", B, C, "# X"], undo: [[A, B, C, "# X"]], why: "nothing" },
  "a slide more in front": { did: [["# A1", B, C]], got: ["# X", "# A1", B, C], undo: [["# X", A, B, C]], why: "nothing" },
  "another slide gone": { did: [["# A1", B, C]], got: ["# A1", C], undo: [[A, C]], why: "nothing" },
  "a slide after a paste of two": { did: [["# P", "# Q", B, C]], got: ["# P", "# Q", B, "# X"], undo: [[A, B, "# X"]], why: "nothing" },
  "one slide of a paste of two": { did: [["# P", "# Q", B, C]], got: ["# P", "# X", B, C], undo: [], why: "ai" },
  "a slide after one that was taken out": { did: [[A, C]], got: [A, "# X"], undo: [[A, B, "# X"]], why: "nothing" },
  "a slide put where one was taken out": { did: [[A, C]], got: [A, "# X", C], undo: [], why: "ai" },
  "the step's slide moved": { did: [["# A1", B, C]], got: [B, "# A1", C], undo: [], why: "other" },
  "one of two that are the same": { did: [["# A1", B, B]], got: ["# A1", B], undo: [[A, B]], why: "nothing" },
  "one of two the step made the same": { did: [[B, B, C]], got: [B, C], undo: [], why: "other" },
};
for (const [what, { did, got, undo, why }] of Object.entries(CASES)) test(`somebody else changed ${what}: undo keeps that, and says why it goes no further`, () => {
  const p = new Person(A, ...(what.includes("the same") && did[0][2] === B ? [B, B] : [B, C]));
  for (const slides of did) p.edits(slides);
  p.gets(got);
  assert.deepEqual([p.all("undo"), p.record.none("undo")], [undo, why]);
  assert.deepEqual(undo.length ? p.all("redo").at(-1) : p.slides, got, "and redo comes back to what they made");
});

test("redo is brought up to their text too, and says why there is none", () => {
  const p = new Person(A, B).edits(["# A1", B]).edits(["# A1", "# B1"]);
  p.all("undo");
  p.gets([A, "# X"], "restore");
  assert.deepEqual([p.all("redo"), p.record.none("redo")], [[["# A1", "# X"]], "restore"]);
  p.edits(["# A2", "# X"]);
  assert.equal(p.record.none("redo"), "nothing", "a step of one's own ends redo, whoever else was there");
});

test("the settings before the slides: theirs stay, and one's own can be undone", () => {
  const front = "---\ntheme: vault\n---\n";
  const mine = UndoRecord.start(deck(A, B)).ownStep(front + deck(A, B), { kind: "whole", at: 0 });
  assert.equal(mine.arrived(front + deck(A, "# X"), "ai").moved("undo")!.record.text, deck(A, "# X"));
  const theirs = UndoRecord.start(deck(A, B)).ownStep(deck("# A1", B), { kind: "whole", at: 0 }).arrived(front + deck("# A1", B), "ai");
  assert.equal(theirs.moved("undo")!.record.text, front + deck(A, B));
});

let seed = 7;
const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % n);

test("whatever is typed, pasted, taken out, undone and redone: undo ends at the first text and redo at the last, one step at a time", () => {
  for (let round = 0; round < 3000; round++) {
    const first = [A, B, B, C].slice(0, 1 + random(4)), p = new Person(...first);
    let n = 0, made = [p.record.text];
    for (let i = 0; i < 14; i++) {
      const what = random(8), at = random(p.slides.length), was = made.indexOf(p.record.text);
      if (what < 5) {
        const slides = p.slides;
        if (what === 4 && slides.length > 1) p.record = p.record.ownStep(removeSlide(p.record.text, at), { kind: "whole", at: p.now });
        else p.edits(what === 3 ? slides.toSpliced(at, 1, `# p${++n}`, B) : slides.with(at, `# t${++n}`), what < 2 ? "typing" : what === 2 ? "fresh" : "whole");
        // what the last step made is not a place to stop at when typing went on with it
        const back = p.record.moved("undo")!.record.text;
        made = [...made.slice(0, made.lastIndexOf(back, was) + 1), p.record.text];
      } else if (what === 5) p.waits(random(3000));
      else {
        const way = what === 6 ? "undo" : "redo", before = p.record.text, none = p.record.none(way);
        p.goes(way);
        assert.equal(p.record.text === before, none !== null, `round ${round}: a step that does nothing, or one without a step`);
      }
    }
    p.all("redo");
    assert.equal(p.record.text, made.at(-1), `round ${round}`);
    p.all("undo");
    assert.equal(p.record.text, deck(...first), `round ${round}`);
  }
});

test("whatever the AI and others change in between, copies and slides taken out included: no undo or redo changes a word of theirs, brings back what they removed, or loses one", () => {
  let undone = 0, others = 0;
  for (let round = 0; round < 6000; round++) {
    // every text says whose it is; copies of one slide are the hard case
    const p = new Person("first 0", "first 1", ...(random(2) ? ["first 1"] : ["first 2"]), "first 3");
    let n = 0;
    /** The slides of others that must be there, as often as they are. */
    let theirs: string[] = [], removed = new Set<string>();
    const made = new Set<string>(), copied = new Set(p.slides.filter((s, i, all) => all.indexOf(s) !== i));
    const holds = (when: string) => {
      const now = p.slides;
      for (const slide of theirs) {
        const [is, was] = [now, theirs].map((all) => all.filter((s) => s === slide).length);
        assert.ok(is === was || (is > was && copied.has(slide)), `round ${round}, ${when}: ${slide} in ${JSON.stringify(now)}`);
      }
      for (const slide of removed) assert.ok(!now.includes(slide), `round ${round}, ${when}: ${slide} is back in ${JSON.stringify(now)}`);
    };
    for (let i = 0; i < 16; i++) {
      const slides = p.slides, at = random(slides.length), what = random(9);
      if (what < 3) {
        // the person leaves the others' slides alone, so that every one of them has to stay
        if (theirs.includes(slides[at])) continue;
        const copy = slides.find((s) => !theirs.includes(s))!;
        // of a slide there twice, one may be the person's: undo and redo may bring it, whoever took the other one out
        if (what === 1) copied.add(copy);
        p.edits(what === 0 && slides.length > 1 ? slides.toSpliced(at, 1) : what === 1 ? slides.toSpliced(at, 1, `mine ${++n}`, copy) : slides.with(at, `mine ${++n}`), random(2) ? "typing" : "whole").waits(random(1500));
      } else if (what < 5) {
        const next = [...slides], how = random(6);
        if (how === 0 && next.length > 1) next.splice(at, 1);
        else if (how === 1) next.splice(at, 0, `theirs ${++n}`);
        else if (how === 2) next[at] = `theirs ${++n}`;
        else if (how === 3) { next[at] = `theirs ${++n}`; next.splice(random(next.length + 1), 0, `theirs ${++n}`); }
        else if (how === 4) { made.add(slides[at]); next.splice(random(next.length + 1), 0, slides[at]); }
        else next.push(...next.splice(at, 1));
        p.gets(next, "other");
        removed = new Set([...removed, ...slides.filter((s) => !next.includes(s) && !copied.has(s))]);
        for (const s of next) removed.delete(s);
        theirs = next.filter((s) => s.startsWith("theirs") || made.has(s));
        assert.deepEqual(p.slides, next);
        others++;
      } else {
        const way = what < 7 ? "undo" : "redo";
        if (!p.record.none(way)) undone++;
        p.goes(way);
        holds(way);
      }
    }
    for (const way of ["undo", "redo", "undo"] as const) while (!p.record.none(way)) { p.goes(way); undone++; holds(`all of ${way}`); }
  }
  assert.ok(undone > 20000 && others > 15000, `${undone} steps, ${others} changes of others`);
});

test("a long visit: a thousand steps, then the AI writes one slide", () => {
  const slides = Array.from({ length: 20 }, (_, i) => `# ${i}\n\n${"words ".repeat(60)}end`), p = new Person(...slides);
  for (let i = 0; i < 1000; i++) p.edits(p.slides.with(i % 20, `# ${i}\n\nmine`));
  const began = performance.now();
  p.gets(p.slides.with(3, "# By the AI"));
  assert.ok(performance.now() - began < 3000, `${performance.now() - began} ms`);
  const back = p.all("undo");
  assert.equal(back.length, 950);
  assert.deepEqual(back.at(-1), slides.with(3, "# By the AI"));
});
