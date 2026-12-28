import { test } from "node:test";
import assert from "node:assert/strict";
import { msg } from "@/lib/i18n/errors";
import { readUnsentWords } from "../unsent";
import { readSpot } from "./text-messages";
import { TextEdits, type Change, type Saved, type Shown } from "./text-edits";

/** A server with one page, that takes its time. */
function open(texts = ["Oak", "Pine", "Oak"], limitMs = 5_000) {
  const sent: Change[] = [], shown: Shown[] = [], stored: string[] = [], held: (() => void)[] = [], looks = { n: 0 };
  let refuse: Saved | null = null, slow = false, n = 1, line = "v";
  const server = [...texts];
  const edits = new TextEdits({
    save: async (c) => {
      sent.push(c);
      if (slow) await new Promise<void>((r) => held.push(r));
      if (refuse) return refuse;
      if (c.base !== `${line}${n}`) return { ok: false, error: msg("page.stale") };
      assert.equal(server[c.run], c.was);
      server[c.run] = c.text;
      return { ok: true, versionId: `${line}${++n}` };
    },
    show: (s) => shown.push(s), changed: () => {}, stored: (v) => stored.push(v), refused: () => { looks.n++; },
  }, limitMs);
  edits.loaded("v1", texts);
  /** Somebody else's version is the newest on the server. */
  const moved = (to: string, now: string[]) => { line = to; n = 1; server.splice(0, server.length, ...now); };
  return { moved, looks, edits, sent, shown, stored, server, refuse: (r: Saved | null) => { refuse = r; }, slow: (on: boolean) => { slow = on; }, answer: () => held.shift()!() };
}
const tick = () => new Promise((r) => setTimeout(r));

test("changes made faster than they are saved go one after another, each over the version before", async () => {
  const t = open();
  t.slow(true);
  t.edits.change(0, [0], "Oak table");
  t.edits.change(1, [1], "Pine table");
  t.edits.change(0, [0], "Oak bench");
  await tick();
  assert.equal(t.sent.length, 1, "the second waits for the first");
  assert.deepEqual(t.edits.texts, ["Oak bench", "Pine table", "Oak"], "what the person sees does not wait");
  for (let i = 0; i < 3; i++) { t.answer(); await tick(); }
  assert.deepEqual(t.server, ["Oak bench", "Pine table", "Oak"]);
  assert.deepEqual(t.stored, ["v2", "v3", "v4"]);
  for (const v of ["v1", "v2", "v3", "v4"]) assert.ok(t.edits.own(v), "older news of the page is not somebody else's version");
  assert.ok(!t.edits.own("v9"));
});

test("undo puts the words back, last change first, and is saved too", async () => {
  const t = open();
  t.edits.change(0, [0], "Ash");
  t.edits.change(1, [1], "Elm");
  t.edits.undo();
  await t.edits.settled();
  assert.deepEqual(t.server, ["Ash", "Pine", "Oak"]);
  t.edits.undo();
  await t.edits.settled();
  assert.deepEqual(t.server, ["Oak", "Pine", "Oak"]);
  assert.ok(!t.edits.canUndo);
});

test("of the same words side by side, the page is told which", async () => {
  const t = open();
  t.edits.change(2, [0, 2], "Ash");
  assert.deepEqual(t.shown, [{ run: 2, was: "Oak", nth: 1, text: "Ash" }]);
  await t.edits.settled();
});

test("words the server refuses are kept with the reason, and the preview shows what is saved", async () => {
  for (const why of [msg("page.busy"), msg("page.stale"), msg("text.changed"), msg("forbidden")]) {
    const t = open();
    t.refuse({ ok: false, error: why });
    t.edits.change(0, [0], "Ash");
    await t.edits.settled();
    assert.deepEqual(t.edits.unsaved.map((u) => [u.was, u.text, u.why]), [["Oak", "Ash", why]]);
    assert.equal(t.edits.texts[0], "Oak");
    assert.deepEqual(t.shown.at(-1), { run: 0, was: "Ash", nth: 0, text: "Oak" });
    assert.ok(!t.edits.canUndo, "nothing was done that could be undone");
    t.refuse(null);
    assert.ok(t.edits.retry(t.edits.unsaved[0]));
    await t.edits.settled();
    assert.equal(t.server[0], "Ash");
    assert.equal(t.edits.unsaved.length, 0);
  }
});

test("after another version came, kept words go back only where it is certain", async () => {
  const kept = async (now: string[]) => {
    const t = open(["Oak", "Pine"]);
    t.refuse({ ok: false, error: msg("page.stale") });
    t.edits.change(1, [1], "Elm");
    await t.edits.settled();
    t.edits.loaded("w1", now);
    t.moved("w", now);
    t.refuse(null);
    const went = t.edits.unsaved.length ? t.edits.retry(t.edits.unsaved[0]) : null;
    await t.edits.settled();
    return { went, server: t.server, left: t.edits.unsaved.length };
  };
  assert.deepEqual(await kept(["Ash", "Pine"]), { went: true, server: ["Ash", "Elm"], left: 0 });
  assert.deepEqual(await kept(["New", "Oak", "Pine"]), { went: true, server: ["New", "Oak", "Elm"], left: 0 });
  assert.deepEqual(await kept(["Pine", "Oak", "Pine"]), { went: false, server: ["Pine", "Oak", "Pine"], left: 1 });
  assert.deepEqual(await kept(["Oak", "Larch"]), { went: false, server: ["Oak", "Larch"], left: 1 });
  assert.deepEqual(await kept(["Oak", "Elm"]), { went: null, server: ["Oak", "Elm"], left: 0 }, "it had arrived, only the answer had not");
});

test("a save that waited while another version was loaded is not made over that one", async () => {
  const t = open();
  t.slow(true);
  t.edits.change(0, [0], "Ash");
  t.edits.change(1, [1], "Elm");
  await tick();
  t.edits.loaded("w1", ["Birch", "Oak", "Pine"]);
  t.slow(false);
  t.answer();
  await t.edits.settled();
  assert.equal(t.sent.length, 1);
  assert.equal(t.edits.base, "w1");
  assert.deepEqual(t.edits.unsaved.map((u) => [u.was, u.text]), [["Pine", "Elm"]], "with the words it was typed over, not what stands in that place now");
});

test("nothing is saved for words left as they were, and all of them gone is refused", () => {
  const t = open();
  assert.ok(t.edits.change(0, [0], "  Oak\n"));
  assert.ok(!t.edits.change(0, [0], " \n "));
  assert.equal(t.edits.waiting, 0);
  assert.equal(t.edits.texts[0], "Oak");
});

const ROOM = { width: 800, height: 600 }, TEXTS = ["Oak", "Pine", "Oak"];
const words = { type: "wd:words", shown: "Oak", runs: [0, 1, 2], nth: 1, lines: [[10, 10, 50, 20]], size: 20, weight: 700, href: null };

test("what the page says about words is taken only as far as the studio's own list bears it out", () => {
  assert.equal(readSpot(words, TEXTS, ROOM)?.run, 2);
  assert.equal(readSpot({ ...words, nth: 0 }, TEXTS, ROOM)?.run, 0);
  assert.equal(readSpot({ ...words, shown: "1,240" }, TEXTS, ROOM)?.run, null, "a script wrote these");
  assert.equal(readSpot({ ...words, runs: [] }, TEXTS, ROOM)?.run, null);
  for (const runs of [[7], [-1], [0.5], ["0"], [null], [NaN]]) assert.equal(readSpot({ ...words, runs, nth: 0 }, TEXTS, ROOM)?.run, null);
});

test("made-up messages give nothing, or something that stays inside the preview", () => {
  for (const m of [null, 1, "x", [], {}, { ...words, lines: null }, { ...words, lines: [] }, { ...words, lines: [["a", 1, 1, 1]] }, { ...words, lines: [[0, 0, Infinity, 5]] }, { ...words, lines: [[900, 10, 50, 20]] }, { ...words, shown: 5 }, { ...words, runs: "0" }]) assert.equal(readSpot(m, TEXTS, ROOM), null, JSON.stringify(m));
  assert.deepEqual(readSpot({ ...words, lines: [[-500, -500, 5000, 5000]] }, TEXTS, ROOM)?.lines, [{ x: 0, y: 0, w: 800, h: 600 }]);
  assert.equal(readSpot({ ...words, size: "9e9" }, TEXTS, ROOM)?.size, 16);
  for (const href of ["javascript:alert(1)", "data:text/html,x", "blob:x", "x", 5, "file:///etc/passwd"]) assert.equal(readSpot({ ...words, href }, TEXTS, ROOM)?.href, null, String(href));
  assert.equal(readSpot({ ...words, href: "https://example.com/" }, TEXTS, ROOM)?.href, "https://example.com/");
});

test("what the server does not have yet: refused, on its way, and in the box, each once", async () => {
  const t = open();
  const left = (typed?: string) => t.edits.left(typed === undefined ? undefined : { run: 1, siblings: [1], typed }).map((u) => [u.was, u.text]);
  assert.deepEqual(left(), []);
  assert.deepEqual(left("Pine"), []);
  assert.deepEqual(left("Pine tree"), [["Pine", "Pine tree"]]);
  assert.deepEqual(left("\u00a0"), [], "no words");
  t.slow(true);
  t.edits.change(1, [1], "Elm");
  t.edits.change(1, [1], "Larch");
  t.edits.change(0, [0, 2], "Ash");
  await tick();
  assert.deepEqual(left(), [["Pine", "Larch"], ["Oak", "Ash"]], "of the same words, what was typed last");
  assert.deepEqual(left("Lime"), [["Oak", "Ash"], ["Pine", "Lime"]]);
  t.answer(); await tick();
  assert.deepEqual(left(), [["Elm", "Larch"], ["Oak", "Ash"]], "over what the server has by now");
  t.answer(); await tick();
  t.refuse({ ok: false, error: msg("page.busy") });
  t.answer(); await tick();
  assert.deepEqual(t.edits.left(), t.edits.unsaved);
  assert.deepEqual(left(), [["Oak", "Ash"]]);
});

test("words that were left behind come back", () => {
  const t = open(["Oak", "Elm"]);
  const entry = (run: number, was: string, text: string) => ({ version: "v1", run, siblings: [run], was, text, why: msg("text.left") });
  t.edits.bringBack([entry(0, "Oak", "Ash")]);
  assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["Ash"]);
});

/** Words typed over run `run` were refused; then the page read `now`. Where Retry puts them: by index, or null when it says that it cannot. */
async function retried(was: string[], run: number, now: string[], { away = false, ownBefore = false } = {}) {
  const t = open(was);
  t.refuse({ ok: false, error: msg("page.busy") });
  t.edits.change(run, [run], "MINE");
  await t.edits.settled();
  t.refuse(null);
  if (ownBefore) { t.edits.change(0, [0], `${was[0]}!`); await t.edits.settled(); }
  const back = open(now), left = readUnsentWords(JSON.parse(JSON.stringify(t.edits.left())))!, s = away ? back : t;
  s.moved("w", now);
  s.edits.loaded("w1", now);
  if (away) s.edits.bringBack(left);
  assert.deepEqual(s.edits.unsaved.map((u) => u.text), ["MINE"], "still there");
  const went = s.edits.retry(s.edits.unsaved[0]);
  await s.edits.settled();
  assert.equal(s.edits.unsaved.length, went ? 0 : 1, "gone only when saved");
  const changed = s.server.flatMap((x, i) => (x === now[i] ? [] : [i]));
  assert.equal(changed.length, went ? 1 : 0);
  return went ? changed[0] : null;
}
const PLACES: [what: string, was: string[], run: number, now: string[], at: number | null][] = [
  ["a row added on top, the same number in the place that has this count now", ["T", "East", "10%", "South", "10%"], 4, ["T", "North", "10%", "East", "10%", "South", "10%"], null],
  ["a row added below", ["East", "10%", "South", "10%"], 1, ["East", "10%", "South", "10%", "West", "10%"], null],
  ["my row removed, the same number left in another one", ["East", "10%", "South", "10%", "Sum"], 3, ["East", "10%", "Sum"], null],
  ["two numbers changed places", ["East", "10%", "South", "20%"], 1, ["East", "20%", "South", "10%"], null],
  ["my row removed, and its number written into the one above", ["East", "12%", "South", "10%", "Sum"], 3, ["East", "10%", "Sum"], null],
  ["the first row removed, and its number written into the next", ["10%", "East", "20%", "South"], 0, ["10%", "South"], null],
  ["months: my number changed, another row got it", ["East", "10", "12", "South", "10", "11"], 2, ["East", "10", "13", "South", "10", "12"], null],
  ["my month removed, the next one has the same number", ["East", "10", "10", "South"], 1, ["East", "10", "South"], null],
  ["the words are gone", ["East", "10%"], 1, ["East", "11%"], null],
  ["a full-width space is another text", ["East", "10\u3000%"], 1, ["East", "10 %"], null],
  ["somebody wrote my very words into another place with this count", ["East", "10%", "South", "10%"], 3, ["North", "10%", "East", "MINE", "South", "10%"], null],
  ["the same in a list of equal words", ["yes", "yes", "yes", "yes", "yes"], 2, ["yes", "yes", "MINE", "yes", "yes", "yes"], null],
  ["in a list of equal words of the same length", ["yes", "yes", "yes", "yes", "no"], 2, ["yes", "yes", "MINE", "no", "yes"], null],
  ["words that stand once, a row added on top", ["East", "10%", "South", "12%"], 3, ["North", "10%", "East", "10%", "South", "12%"], 5],
  ["a label that stands once between equal numbers, a row added on top", ["East", "10%", "South", "10%"], 2, ["North", "10%", "East", "10%", "South", "10%"], 4],
  ["between equal signs, my number changed and another one became it", ["|", "10%", "|", "20%", "|"], 1, ["|", "12%", "|", "10%", "|"], null],
  ["the label stands twice by now, and my number is beside the other one", ["East", "10%", "Total"], 1, ["East", "12%", "East", "10%", "Sum"], null],
  ["rows in another order", ["East", "10%", "South", "20%"], 1, ["South", "20%", "East", "10%"], 3],
  ["items of a list in another order", ["A", "B", "C"], 1, ["B", "C", "A"], 0],
  ["the heading above changed", ["Party", "At 6"], 1, ["Ball", "At 6"], 1],
  ["a line put right above", ["Party", "At 6", "Bye"], 1, ["Party", "New", "At 6", "Bye"], 2],
  ["a line put right below", ["Party", "At 6", "Bye"], 1, ["Party", "At 6", "New", "Bye"], 1],
  ["a line below the title", ["Party", "At 6"], 0, ["Party", "New", "At 6"], 0],
];
test("somebody else changed the page: Retry writes into the place that was clicked or into none, and the words stay until then", async () => {
  for (const [what, was, run, now, at] of PLACES) for (const away of [false, true]) assert.equal(await retried(was, run, now, { away }), at, `${what}${away ? ", after having been away" : ""}`);
});

test("own saves in between change nothing about the place, and do not make a number that stood twice stand once", async () => {
  const t = open(["East", "10%", "South", "10%"]);
  t.refuse({ ok: false, error: msg("page.busy") });
  t.edits.change(3, [3], "25%");
  await t.edits.settled();
  t.refuse(null);
  t.edits.change(0, [0], "East side"); t.edits.change(2, [2], "South side"); t.edits.change(1, [1], "11%");
  await t.edits.settled();
  t.edits.undo();
  await t.edits.settled();
  assert.ok(t.edits.retry(t.edits.unsaved[0]));
  await t.edits.settled();
  assert.deepEqual(t.server, ["East side", "10%", "South side", "25%"]);
  assert.equal(await retried(["East", "10%", "South", "10%"], 3, ["North", "10%", "East!", "10%", "South", "10%"], { ownBefore: true, away: true }), null);

  const u = open(["East", "10%", "South", "10%"]);
  u.refuse({ ok: false, error: msg("page.busy") });
  u.edits.change(3, [3], "25%");
  await u.edits.settled();
  u.refuse(null);
  u.edits.change(3, [3], "30%");
  await u.edits.settled();
  assert.ok(!u.edits.retry(u.edits.unsaved[0]), "the place reads otherwise by now; the other 10% is none of its business");
  assert.deepEqual(u.server, ["East", "10%", "South", "30%"]);
});

test("words of an older entry, without a version, go back only where they stand once", () => {
  for (const [now, at] of [[["North", "10%", "East", "10%"], null], [["North", "East", "10%"], 2]] as [string[], number | null][]) {
    const t = open([...now]);
    t.edits.bringBack(readUnsentWords([{ run: 1, siblings: [1], was: "10%", text: "25%", why: "text.left" }, null, { run: 1, siblings: [1], was: "10%", text: "x", version: 5, place: "?" }])!);
    assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["25%", "x"]);
    assert.equal(t.edits.retry(t.edits.unsaved[0]), at !== null);
    assert.deepEqual(t.edits.texts, at === null ? now : now.with(at, "25%"));
  }
});

test("a save that arrived without an answer is recognized by the page, and what waited behind it keeps its place", async () => {
  for (const away of [false, true]) {
    const t = open(["East", "10%", "South", "10%"]);
    t.slow(true);
    t.edits.change(1, [1], "11%");
    t.edits.change(3, [3], "25%");
    await tick();
    const left = readUnsentWords(JSON.parse(JSON.stringify(t.edits.left())))!, now = ["East", "11%", "South", "10%"];
    const s = away ? open(now) : t;
    s.moved("w", now);
    s.edits.loaded("w1", now);
    if (away) s.edits.bringBack(left); else { t.refuse({ ok: false, error: msg("text.save") }); t.slow(false); t.answer(); await t.edits.settled(); t.refuse(null); }
    assert.deepEqual(s.edits.unsaved.map((u) => u.text), ["25%"]);
    assert.ok(s.edits.retry(s.edits.unsaved[0]));
    await s.edits.settled();
    assert.deepEqual(s.server, ["East", "11%", "South", "25%"]);
  }
});

test("words not saved for one place are not replaced by those for the place that has its number in another version", async () => {
  const t = open(["East", "10%", "South", "10%"]);
  t.refuse({ ok: false, error: msg("page.busy") });
  t.edits.change(3, [3], "25%");
  await t.edits.settled();
  t.edits.loaded("w1", ["North", "10%", "East", "10%", "South", "10%"]);
  t.edits.change(3, [3], "40%");
  assert.deepEqual(t.edits.left().map((u) => u.text), ["25%", "40%"]);
  await t.edits.settled();
  assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["25%", "40%"]);

  const w = open(["East", "10%", "South", "10%"]);
  w.slow(true);
  w.edits.change(3, [3], "25%");
  await tick();
  w.edits.loaded("w1", ["North", "10%", "East", "10%", "South", "10%"]);
  w.edits.change(3, [3], "40%");
  assert.deepEqual(w.edits.left().map((u) => u.text), ["25%", "40%"], "on their way, too");
});

test("no answer to a save: after the limit it counts as not saved, and so does what waited for it; an answer that comes late is looked at", async () => {
  const t = open(["Oak", "Pine"], 40);
  t.slow(true);
  t.edits.change(0, [0], "Ash");
  t.edits.change(1, [1], "Elm");
  const from = performance.now();
  await t.edits.settled();
  assert.ok(performance.now() - from < 1000);
  assert.deepEqual(t.edits.unsaved.map((u) => [u.was, u.text, u.why]), [["Oak", "Ash", msg("text.save")], ["Pine", "Elm", msg("text.save")]]);
  assert.equal(t.sent.length, 1, "nothing is sent over a page that may be changing");
  const looks = t.looks.n;
  t.answer(); await tick();
  assert.equal(t.looks.n, looks + 1);
  t.edits.loaded("v2", [...t.server]);
  assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["Elm"]);
  t.slow(false);
  assert.ok(t.edits.retry(t.edits.unsaved[0]));
  await t.edits.settled();
  assert.deepEqual(t.server, ["Ash", "Elm"]);
});
