import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { msg } from "@/lib/i18n/errors";
import { dropUnsentEntry, keepUnsentEntry, readUnsentEntries, readUnsentWord, readUnsentWords } from "../unsent";
import { readSpot } from "./text-messages";
import { markRuns, replaceRun } from "./text-runs";
import { TextEdits, type Saved, type Shown, type Unsaved } from "./text-edits";
import type { Change } from "./version-id";

const sha256 = (html: string) => createHash("sha256").update(html).digest("hex");
/** The id the server gives to the version a save makes. */
const idAfter = (c: Change, html: string) => sha256(JSON.stringify([c.base, c.run, c.was, c.text, sha256(html)]));
const paragraphs = (texts: string[]) => texts.map((t) => `<p>${t}</p>`).join("");
type Page = string[] | string;
const htmlOf = (page: Page) => (typeof page === "string" ? page : paragraphs(page));

/** A server with one page, that takes its time. The page is HTML, or texts that each get a paragraph. */
function open(page: Page = ["Oak", "Pine", "Oak"], limitMs = 5_000) {
  const sent: Change[] = [], shown: Shown[] = [], stored: string[] = [], held: (() => void)[] = [], looks = { n: 0 };
  let refuse: Saved | null = null, slow = false, version = "v1", html = htmlOf(page);
  const edits = new TextEdits({
    save: async (c) => {
      sent.push(c);
      if (slow) await new Promise<void>((r) => held.push(r));
      if (refuse) return refuse;
      if (c.base !== version) return { ok: false, error: msg("page.stale") };
      const made = replaceRun(html, c.run, c.was, c.text);
      assert.ok("html" in made, "the words sent as the old ones stand there");
      html = made.html;
      version = idAfter(c, html);
      return { ok: true, versionId: version, mark: sha256(html) };
    },
    show: (s) => shown.push(s), changed: () => {}, stored: (v) => stored.push(v), refused: () => { looks.n++; },
  }, limitMs);
  /** The preview shows what the server has. */
  const loads = () => edits.loaded(version, markRuns(html).texts, sha256(html));
  /** Another version is the newest on the server. */
  const moved = (to: string, now: Page) => { version = to; html = htmlOf(now); };
  loads();
  return {
    moved, loads, looks, edits, sent, shown, stored, refuse: (r: Saved | null) => { refuse = r; }, slow: (on: boolean) => { slow = on; }, answer: () => held.shift()!(),
    get html() { return html; }, get server() { return markRuns(html).texts; },
  };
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
  assert.equal(new Set(t.stored).size, 3);
  for (const v of ["v1", ...t.stored]) assert.ok(t.edits.own(v), "older news of the page is not somebody else's version");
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

test("Retry requires unchanged page text across versions", async () => {
  const kept = async (now: string[], arrived = false) => {
    const t = open(["Oak", "Pine"]);
    t.refuse({ ok: false, error: msg("page.stale") });
    t.edits.change(1, [1], "Elm");
    await t.edits.settled();
    t.moved(arrived ? idAfter(t.sent[0], paragraphs(now)) : "w1", now);
    t.loads();
    t.refuse(null);
    const went = t.edits.unsaved.length ? t.edits.retry(t.edits.unsaved[0]) : null;
    await t.edits.settled();
    return { went, server: t.server, left: t.edits.unsaved.length };
  };
  assert.deepEqual(await kept(["Ash", "Pine"]), { went: false, server: ["Ash", "Pine"], left: 1 });
  assert.deepEqual(await kept(["New", "Oak", "Pine"]), { went: false, server: ["New", "Oak", "Pine"], left: 1 });
  assert.deepEqual(await kept(["Pine", "Oak", "Pine"]), { went: false, server: ["Pine", "Oak", "Pine"], left: 1 });
  assert.deepEqual(await kept(["Oak", "Larch"]), { went: false, server: ["Oak", "Larch"], left: 1 });
  assert.deepEqual(await kept(["Oak", "Elm"], true), { went: null, server: ["Oak", "Elm"], left: 0 }, "it had arrived, only the answer had not");
});

test("a save that waited while another version was loaded is not made over that one", async () => {
  const t = open();
  t.slow(true);
  t.edits.change(0, [0], "Ash");
  t.edits.change(1, [1], "Elm");
  await tick();
  const theirs = paragraphs(["Birch", "Oak", "Pine"]);
  t.edits.loaded("w1", markRuns(theirs).texts, sha256(theirs));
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
  s.moved("w1", now);
  s.loads();
  if (away) s.edits.bringBack(left);
  assert.deepEqual(s.edits.unsaved.map((u) => u.text), ["MINE"], "still there");
  const went = s.edits.retry(s.edits.unsaved[0]);
  await s.edits.settled();
  assert.equal(s.edits.unsaved.length, went ? 0 : 1, "gone only when saved");
  const changed = s.server.flatMap((x, i) => (x === now[i] ? [] : [i]));
  assert.equal(changed.length, went ? 1 : 0);
  return went ? changed[0] : null;
}
const PLACES: [what: string, was: string[], run: number, now: string[]][] = [
  ["a row added on top, the same number in the place that has this count now", ["T", "East", "10%", "South", "10%"], 4, ["T", "North", "10%", "East", "10%", "South", "10%"]],
  ["a row added below", ["East", "10%", "South", "10%"], 1, ["East", "10%", "South", "10%", "West", "10%"]],
  ["my row removed, the same number left in another one", ["East", "10%", "South", "10%", "Sum"], 3, ["East", "10%", "Sum"]],
  ["two numbers changed places", ["East", "10%", "South", "20%"], 1, ["East", "20%", "South", "10%"]],
  ["my row removed, and its number written into the one above", ["East", "12%", "South", "10%", "Sum"], 3, ["East", "10%", "Sum"]],
  ["the first row removed, and its number written into the next", ["10%", "East", "20%", "South"], 0, ["10%", "South"]],
  ["months: my number changed, another row got it", ["East", "10", "12", "South", "10", "11"], 2, ["East", "10", "13", "South", "10", "12"]],
  ["my month removed, the next one has the same number", ["East", "10", "10", "South"], 1, ["East", "10", "South"]],
  ["the words are gone", ["East", "10%"], 1, ["East", "11%"]],
  ["a full-width space is another text", ["East", "10\u3000%"], 1, ["East", "10 %"]],
  ["somebody wrote my very words into another place with this count", ["East", "10%", "South", "10%"], 3, ["North", "10%", "East", "MINE", "South", "10%"]],
  ["the same in a list of equal words", ["yes", "yes", "yes", "yes", "yes"], 2, ["yes", "yes", "MINE", "yes", "yes", "yes"]],
  ["in a list of equal words of the same length", ["yes", "yes", "yes", "yes", "no"], 2, ["yes", "yes", "MINE", "no", "yes"]],
  ["words that stand once, a row added on top", ["East", "10%", "South", "12%"], 3, ["North", "10%", "East", "10%", "South", "12%"]],
  ["a label that stands once between equal numbers, a row added on top", ["East", "10%", "South", "10%"], 2, ["North", "10%", "East", "10%", "South", "10%"]],
  ["between equal signs, my number changed and another one became it", ["|", "10%", "|", "20%", "|"], 1, ["|", "12%", "|", "10%", "|"]],
  ["the label stands twice by now, and my number is beside the other one", ["East", "10%", "Total"], 1, ["East", "12%", "East", "10%", "Sum"]],
  ["rows in another order", ["East", "10%", "South", "20%"], 1, ["South", "20%", "East", "10%"]],
  ["items of a list in another order", ["A", "B", "C"], 1, ["B", "C", "A"]],
  ["the heading above changed", ["Party", "At 6"], 1, ["Ball", "At 6"]],
  ["a line put right above", ["Party", "At 6", "Bye"], 1, ["Party", "New", "At 6", "Bye"]],
  ["a line put right below", ["Party", "At 6", "Bye"], 1, ["Party", "At 6", "New", "Bye"]],
  ["a line below the title", ["Party", "At 6"], 0, ["Party", "New", "At 6"]],
];
test("somebody else changed the page: Retry never writes, even for unique words", async () => {
  for (const [what, was, run, now] of PLACES) for (const away of [false, true]) assert.equal(await retried(was, run, now, { away }), null, `${what}${away ? ", after having been away" : ""}`);
});

test("unchanged text in a new version keeps the original index even for repeated words", async () => {
  const page = ["East", "10%", "South", "10%"];
  for (const away of [false, true]) assert.equal(await retried(page, 3, page, { away }), 3);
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
  u.edits.change(3, [3], "30%", u.edits.draftEntry(3)?.id);
  await u.edits.settled();
  assert.equal(u.edits.unsaved.length, 0, "saving the edited draft supersedes that draft");
  assert.deepEqual(u.server, ["East", "10%", "South", "30%"]);
  // bringBack an older unsaved entry for run 3 (was "10%"): now run 3 reads "30%", so Retry must not touch run 1 ("10%")
  u.edits.bringBack([{ run: 3, siblings: [3], was: "10%", text: "25%", why: msg("page.busy"), version: "v1", before: sha256(u.html) }]);
  assert.ok(!u.edits.retry(u.edits.unsaved[0]), "the place reads otherwise by now; the other 10% is none of its business");
  assert.deepEqual(u.server, ["East", "10%", "South", "30%"]);
});

test("words of an older entry, without a version, are kept for copying", () => {
  for (const now of [["North", "10%", "East", "10%"], ["North", "East", "10%"]]) {
    const t = open([...now]);
    t.edits.bringBack(readUnsentWords([{ run: 1, siblings: [1], was: "10%", text: "25%", why: "text.left" }, null, { run: 1, siblings: [1], was: "10%", text: "x", version: 5, place: "?" }])!);
    assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["25%", "x"]);
    assert.equal(t.edits.retry(t.edits.unsaved[0]), false);
    assert.deepEqual(t.edits.texts, now);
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
    s.moved(idAfter(t.sent[0], paragraphs(now)), now);
    s.loads();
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
  t.moved("w1", ["North", "10%", "East", "10%", "South", "10%"]);
  t.loads();
  t.edits.change(3, [3], "40%");
  assert.deepEqual(t.edits.left().map((u) => u.text), ["25%", "40%"]);
  await t.edits.settled();
  assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["25%", "40%"]);

  const w = open(["East", "10%", "South", "10%"]);
  w.slow(true);
  w.edits.change(3, [3], "25%");
  await tick();
  w.moved("w1", ["North", "10%", "East", "10%", "South", "10%"]);
  w.loads();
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
  t.loads();
  assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["Elm"]);
  t.slow(false);
  assert.ok(t.edits.retry(t.edits.unsaved[0]));
  await t.edits.settled();
  assert.deepEqual(t.server, ["Ash", "Elm"]);
});

const row = (...cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
const table = (...rows: string[]) => `<table>${rows.join("")}</table>`;
/** Pages that differ although their words, one after another, are the same. */
const SAME_WORDS: [what: string, was: string, run: number, now: string][] = [
  ["South has no number any more, and a new row without a name has it", table(row("East", "10%"), row("South", "10%")), 3, table(row("East", "10%"), row("South", ""), row("", "10%"))],
  ["a space that the page shows became a line break", "<pre>A  B</pre>", 0, "<pre>A\nB</pre>"],
  ["another tag", "<p>East</p><p>10%</p>", 1, "<p>East</p><h2>10%</h2>"],
  ["another attribute", "<p>East</p><p>10%</p>", 1, `<p>East</p><p title="South">10%</p>`],
];
test("the same words in other HTML are another page: Retry writes nothing and keeps what was typed for copying", async () => {
  for (const [what, was, run, now] of SAME_WORDS) for (const away of [false, true]) {
    assert.deepEqual(markRuns(now).texts, markRuns(was).texts, what);
    const t = open(was);
    t.refuse({ ok: false, error: msg("page.busy") });
    t.edits.change(run, [run], "25%");
    await t.edits.settled();
    const s = away ? open(now) : t;
    s.refuse(null);
    s.moved("w1", now);
    s.loads();
    if (away) s.edits.bringBack(readUnsentWords(JSON.parse(JSON.stringify(t.edits.left())))!);
    const went = s.edits.retry(s.edits.unsaved[0]);
    await s.edits.settled();
    assert.equal(s.html, now, what);
    assert.equal(went, false, what);
    assert.deepEqual(s.edits.unsaved.map((u) => [u.version, u.text, u.gone]), [["v1", "25%", true]], what);
  }
});

test("a save without an answer has not arrived because another page reads the same, and what waited behind it moves nowhere", async () => {
  const was = table(row("East", "10%"), row("South", "10%")), now = table(row("East", "11%"), row("South", ""), row("", "10%"));
  for (const away of [false, true]) {
    const t = open(was);
    t.slow(true);
    t.edits.change(1, [1], "11%");
    t.edits.change(3, [3], "25%");
    await tick();
    const left = readUnsentWords(JSON.parse(JSON.stringify(t.edits.left())))!, s = away ? open(now) : t;
    s.moved("w1", now);
    s.loads();
    if (away) s.edits.bringBack(left); else { t.slow(false); t.answer(); await t.edits.settled(); }
    assert.deepEqual(s.edits.unsaved.map((u) => u.text), ["11%", "25%"]);
    for (const u of [...s.edits.unsaved]) assert.equal(s.edits.retry(u), false);
    await s.edits.settled();
    assert.equal(s.html, now);
  }
});

/** The id under which a studio could take another page for its own save: the one it asked for, if it asks for one. */
const taken = (c: Change) => (c as { id?: string }).id ?? "w1";
test("another page under the id of a save without an answer is not that save: nothing typed is dropped, and what waited moves nowhere", async () => {
  const was = table(row("East", "10%"), row("South", "10%")), now = table(row("East", "11%"), row("South", ""), row("", "10%"));
  for (const away of [false, true]) {
    const t = open(was);
    t.slow(true);
    t.edits.change(1, [1], "11%");
    t.edits.change(3, [3], "25%");
    await tick();
    const left = readUnsentWords(JSON.parse(JSON.stringify(t.edits.left())))!, s = away ? open(now) : t;
    s.moved(taken(t.sent[0]), now);
    s.loads();
    if (away) s.edits.bringBack(left); else { t.refuse({ ok: false, error: msg("text.save") }); t.slow(false); t.answer(); await t.edits.settled(); t.refuse(null); }
    assert.deepEqual(s.edits.unsaved.map((u) => [u.version, u.text]), [["v1", "11%"], ["v1", "25%"]]);
    for (const u of [...s.edits.unsaved]) assert.equal(s.edits.retry(u), false);
    await s.edits.settled();
    assert.equal(s.html, now);
  }
});

test("the version the words were typed on, with other HTML by now, is another page too", async () => {
  const was = table(row("East", "10%"), row("South", "10%")), now = table(row("East", "10%"), row("South", ""), row("", "10%"));
  const t = open(was);
  t.refuse({ ok: false, error: msg("page.busy") });
  t.edits.change(3, [3], "25%");
  await t.edits.settled();
  t.refuse(null);
  t.moved("v1", now);
  t.loads();
  assert.equal(t.edits.retry(t.edits.unsaved[0]), false);
  await t.edits.settled();
  assert.equal(t.html, now);
  assert.deepEqual(t.edits.unsaved.map((u) => [u.text, u.gone]), [["25%", true]]);
});

test("the very same HTML in a new version, also after own saves, keeps the place", async () => {
  for (const away of [false, true]) {
    const t = open(table(row("East", "10%"), row("South", "10%")));
    t.refuse({ ok: false, error: msg("page.busy") });
    t.edits.change(3, [3], "25%");
    await t.edits.settled();
    t.refuse(null);
    t.edits.change(1, [1], "11%");
    await t.edits.settled();
    const now = t.html, s = away ? open(now) : t;
    s.moved("w1", now);
    s.loads();
    if (away) s.edits.bringBack(readUnsentWords(JSON.parse(JSON.stringify(t.edits.left())))!);
    assert.ok(s.edits.retry(s.edits.unsaved[0]));
    await s.edits.settled();
    assert.equal(s.html, table(row("East", "11%"), row("South", "25%")));
  }
});

test("Retry of a save that arrived without an answer is known by the page too, and is not made twice", async () => {
  const t = open(["Oak", "Pine"], 40);
  t.slow(true);
  t.edits.change(0, [0], "Ash");
  await t.edits.settled();
  t.slow(false);
  t.answer();
  await tick();
  assert.deepEqual(t.server, ["Ash", "Pine"]);
  assert.ok(t.edits.retry(t.edits.unsaved[0]));
  await t.edits.settled();
  assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["Ash"], "refused: the version is not the newest any more");
  t.loads();
  assert.deepEqual(t.edits.unsaved, []);
});

test("r7-1: draftOf returns unsaved draft on the same spot, reverting clears it, and left does not duplicate it", async () => {
  const t = open(["Title", "Body"]);
  t.refuse({ ok: false, error: msg("text.offline") });
  t.edits.change(0, [0], "Title v1");
  await t.edits.settled();
  assert.equal(t.edits.draftOf(0), "Title v1");
  assert.equal(t.edits.draftOf(1), "Body");
  // open box on run 0 with updated text replaces the unsaved draft in left() without duplicating
  const left = t.edits.left({ run: 0, siblings: [0], typed: "Title v2" });
  assert.deepEqual(left.map((u) => [u.run, u.text]), [[0, "Title v2"]]);
  // reverting back to server text clears the unsaved draft
  t.edits.change(0, [0], "Title");
  assert.equal(t.edits.unsaved.length, 0);
  assert.equal(t.edits.draftOf(0), "Title");
});

test("r8: changed page HTML never writes back (different spot, CE-3 nested card, CE-6 brought-back draft, r6 legacy entries); paste clears only matching gone", async () => {
  const page = `<!doctype html><html><body><section><h1>Hero</h1><p>Sub</p></section><table><tbody>${row("East", "10%")}${row("South", "20%")}</tbody></table></body></html>`;

  // 1. Another tab edited a different spot (East -> North): never auto-writes, immediately gone, manual Retry refused
  {
    const t = open(page);
    const other = page.replace("East", "North");
    t.moved("v2", other);
    t.edits.change(5, [5], "25%");
    await t.edits.settled();
    const sentBefore = t.sent.length;
    t.loads();
    await t.edits.settled();
    assert.equal(t.sent.length, sentBefore, "never auto-retries onto different HTML");
    assert.equal(t.html, other);
    assert.deepEqual(t.edits.unsaved.map((u) => [u.text, u.gone]), [["25%", true]]);
    assert.equal(t.edits.retry(t.edits.unsaved[0]), false, "manual Retry is refused when HTML changed");
    assert.equal(t.html, other);
  }

  // 2. CE-3: nested repeating card with inner 2-run container whose outer card header changed -> never writes back
  {
    const cards = `<!doctype html><html><body><div class="cards"><div class="card"><div class="head"><span>East</span><span>Q1</span></div><div class="body"><p>Metric:</p><p>10%</p></div></div><div class="card"><div class="head"><span>South</span><span>Q2</span></div><div class="body"><p>Total:</p><p>20%</p></div></div></div></body></html>`;
    const t = open(cards);
    const renamed = cards.replace("East", "West");
    t.moved("v2", renamed);
    t.edits.change(3, [3], "15%");
    await t.edits.settled();
    t.loads();
    await t.edits.settled();
    assert.equal(t.html, renamed);
    assert.deepEqual(t.edits.unsaved.map((u) => [u.text, u.gone]), [["15%", true]]);
    assert.equal(t.edits.retry(t.edits.unsaved[0]), false);
  }

  // 3. CE-6: brought-back offline draft onto a changed page -> never auto-writes, immediately gone, manual Retry refused
  {
    const t = open(page);
    const other = page.replace("East", "North");
    t.refuse({ ok: false, error: msg("text.offline") });
    t.edits.change(5, [5], "25%");
    await t.edits.settled();
    const saved = readUnsentWords(JSON.parse(JSON.stringify(t.edits.left())))!;
    const fresh = open(other);
    fresh.moved("v2", other);
    fresh.loads();
    fresh.edits.bringBack(saved);
    await fresh.edits.settled();
    assert.equal(fresh.sent.length, 0, "bringBack never auto-sends");
    assert.deepEqual(fresh.edits.unsaved.map((u) => [u.text, u.gone]), [["25%", true]], "immediately marked gone so no doomed Retry button");
    assert.equal(fresh.edits.retry(fresh.edits.unsaved[0]), false, "manual Retry refused on changed HTML");
    assert.equal(fresh.html, other);
  }

  // 4. Round 6 legacy entries: only exact same whole-page HTML allows retry
  {
    const html = `<!doctype html><table>${row("East", "10%")}${row("South", "10%")}</table>`;
    const mark = sha256(html);
    const base = { run: 3, siblings: [1, 3], was: "10%", text: "25%", why: "text.left" };
    const cases: [string, object, boolean][] = [
      ["no version", base, false],
      ["reads only", { ...base, version: "v1", reads: "1.2" }, false],
      ["near only", { ...base, version: "v1", near: ["South", null] }, false],
      ["same page", { ...base, version: "v1", before: mark, makes: "a".repeat(32) }, true],
      ["wrong before mark", { ...base, version: "v0", before: "0", makes: "v1" }, false],
      ["other version with exact same HTML", { ...base, version: "v0", before: mark, makes: "b".repeat(32) }, true],
    ];
    for (const [name, entry, may] of cases) {
      const s = open(html);
      s.edits.bringBack(readUnsentWords(JSON.parse(JSON.stringify([entry])))!);
      assert.equal(s.sent.length, 0, name);
      assert.equal(s.edits.unsaved[0]?.gone, may ? undefined : true, name);
      assert.equal(s.edits.retry(s.edits.unsaved[0]), may, name);
      await s.edits.settled();
      assert.equal(s.sent.length, may ? 1 : 0, name);
    }
  }

  // 5. Pasting and saving text matching one `gone` entry clears ONLY that entry when it was explicitly copied on this page
  {
    const t = open(page);
    const other = page.replace("Hero", "Hero X").replace("Sub", "Sub X");
    t.moved("v2", other);
    t.edits.change(0, [0], "My Hero");
    t.edits.change(1, [1], "My Sub");
    await t.edits.settled();
    t.loads();
    await t.edits.settled();
    assert.equal(t.edits.unsaved.length, 2);
    t.edits.markCopied(t.edits.unsaved.find((u) => u.text === "My Hero")!);
    t.edits.change(0, [0], "My Hero");
    await t.edits.settled();
    assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["My Sub"], "only the explicitly copied gone entry is cleared");
  }
});

test("r9 mutation guards: each condition in retry(), meet(), and draftOf() independently blocks stale writes or stale drafts", async () => {
  const html = paragraphs(["Oak", "Pine"]);
  const mark = sha256(html);
  const baseEntry = (): Unsaved => ({ id: "g1", version: "v1", run: 0, siblings: [0], was: "Oak", text: "Ash", why: msg("text.offline"), before: mark });

  // #4 retry(): entry.gone alone must refuse even when version, before, and was all match
  {
    const t = open(["Oak", "Pine"]);
    const e = { ...baseEntry(), gone: true };
    t.edits.unsaved = [e];
    assert.equal(t.edits.retry(e), false);
    await t.edits.settled();
    assert.equal(t.sent.length, 0);
  }

  // #5 retry(): entry.version !== this.base alone must refuse even when gone is falsy and before & was match
  {
    const t = open(["Oak", "Pine"]);
    const e = { ...baseEntry(), version: "v0" };
    t.edits.unsaved = [e];
    assert.equal(t.edits.retry(e), false);
    assert.equal(e.gone, true);
    await t.edits.settled();
    assert.equal(t.sent.length, 0);
  }

  // #6 retry(): entry.before !== this.keptMark alone must refuse even when gone is falsy and version & was match
  {
    const t = open(["Oak", "Pine"]);
    const e = { ...baseEntry(), before: "different-mark" };
    t.edits.unsaved = [e];
    assert.equal(t.edits.retry(e), false);
    assert.equal(e.gone, true);
    await t.edits.settled();
    assert.equal(t.sent.length, 0);
  }

  // #7 retry(): this.texts[entry.run] !== entry.was alone must refuse even when gone is falsy and version & before match
  {
    const t = open(["Oak", "Pine"]);
    const e = { ...baseEntry(), was: "Birch" };
    t.edits.unsaved = [e];
    assert.equal(t.edits.retry(e), false);
    assert.equal(e.gone, true);
    await t.edits.settled();
    assert.equal(t.sent.length, 0);
  }

  // #8 meet(): u.version !== null alone must mark gone even when before === keptMark and texts[run] === was
  {
    const t = open(["Oak", "Pine"]);
    t.edits.bringBack([{ ...baseEntry(), version: null }]);
    assert.equal(t.edits.unsaved[0].gone, true);
    assert.equal(t.edits.unsaved[0].version, null);
  }

  // #9 meet(): this.texts[u.run] === u.was alone must mark gone even when version !== null and before === keptMark
  {
    const t = open(["Oak", "Pine"]);
    t.edits.bringBack([{ ...baseEntry(), was: "Birch" }]);
    assert.equal(t.edits.unsaved[0].gone, true);
  }

  // #10 draftOf(): !u.gone alone must prevent returning draft text even when version, before, run, and was match
  {
    const t = open(["Oak", "Pine"]);
    t.edits.unsaved = [{ ...baseEntry(), gone: true }];
    assert.equal(t.edits.draftOf(0), "Oak");
  }

  // #11 draftOf(): u.before === this.keptMark alone must prevent returning draft text even when !gone, version, run, and was match
  {
    const t = open(["Oak", "Pine"]);
    t.edits.unsaved = [{ ...baseEntry(), before: "different-mark" }];
    assert.equal(t.edits.draftOf(0), "Oak");
  }
});

test("r9-ce-1, r9-ce-2, r9-ce-3: per-id operations when two tabs edit the same spot never delete or erase another tab's distinct draft", async () => {
  const fakeStore = () => {
    const items = new Map<string, string>();
    const store = {
      get length() { return items.size; },
      key: (i: number) => [...items.keys()][i] ?? null,
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    };
    return { items, store };
  };
  const makeServer = (initialLines: string[]) => {
    let html = paragraphs(initialLines), version = "v1", mark = sha256(html), offline = false;
    return {
      get html() { return html; },
      get version() { return version; },
      get mark() { return mark; },
      setOffline(v: boolean) { offline = v; },
      async save(c: Change): Promise<Saved> {
        if (offline) return { ok: false, error: msg("text.offline") };
        if (c.base !== version) return { ok: false, error: msg("page.stale") };
        const res = replaceRun(html, c.run, c.was, c.text);
        if ("refused" in res) return { ok: false, error: msg("text.changed") };
        html = res.html;
        mark = sha256(html);
        version = idAfter(c, html);
        return { ok: true, versionId: version, mark };
      },
    };
  };
  const makeTab = (store: ReturnType<typeof fakeStore>["store"], server: ReturnType<typeof makeServer>) => {
    const persisted = new Map<string, { text: string; raw: string }>();
    let edits!: TextEdits;
    const remember = () => {
      for (const entry of edits.left()) {
        const raw = JSON.stringify(entry);
        const prev = persisted.get(entry.id);
        if (prev && prev.raw === raw) continue;
        const textChanged = !prev || prev.text !== entry.text;
        if (keepUnsentEntry(() => store, "u1", "d1", "page-text", entry.id, entry, !textChanged)) {
          persisted.set(entry.id, { text: entry.text, raw });
        }
      }
    };
    edits = new TextEdits({
      save: (c) => server.save(c),
      show: () => {},
      changed: remember,
      stored: () => {},
      refused: () => {},
      resolved: (entry) => {
        dropUnsentEntry(() => store, "u1", "d1", "page-text", entry.id, entry.text);
        persisted.delete(entry.id);
      },
    }, 5000);
    return {
      edits,
      load(texts: string[]) {
        edits.loaded(server.version, texts, server.mark);
        const entries = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
        for (const e of entries) persisted.set(e.id, { text: e.text, raw: JSON.stringify(e) });
        edits.bringBack(entries);
      },
    };
  };

  // R9-CE-1: Two tabs edit the SAME spot offline -> Tab 3 retries Tab 1's draft to success ->
  // Tab 2's draft stays in UI & localStorage, marked gone (copy/discard only, no auto-write or retry)
  {
    const { store } = fakeStore();
    const server = makeServer(["原标题", "原正文"]);
    const tab1 = makeTab(store, server), tab2 = makeTab(store, server);
    tab1.load(["原标题", "原正文"]);
    tab2.load(["原标题", "原正文"]);
    server.setOffline(true);
    tab1.edits.change(0, [0], "甲标签页打的字");
    await tab1.edits.settled();
    tab2.edits.change(0, [0], "乙标签页打的字");
    await tab2.edits.settled();
    assert.equal(readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord).length, 2);

    server.setOffline(false);
    const tab3 = makeTab(store, server);
    tab3.load(["原标题", "原正文"]);
    assert.equal(tab3.edits.unsaved.length, 2);
    const tab1Entry = tab3.edits.unsaved.find((u) => u.text === "甲标签页打的字")!;
    assert.equal(tab3.edits.retry(tab1Entry), true);
    await tab3.edits.settled();

    const storedAfter = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.equal(storedAfter.some((u) => u.text === "乙标签页打的字"), true, "R9-CE-1: Tab 2 draft must stay in localStorage");
    const tab2Entry = tab3.edits.unsaved.find((u) => u.text === "乙标签页打的字");
    assert.ok(tab2Entry, "R9-CE-1: Tab 2 draft must stay in UI");
    assert.equal(tab2Entry.gone, true, "R9-CE-1: Tab 2 draft must be marked gone (copy/discard only) since the spot changed");
    assert.equal(tab3.edits.retry(tab2Entry), false, "R9-CE-1: Tab 2 draft must not auto-write or retry onto changed spot");
  }

  // R9-CE-2: Two tabs edit the SAME spot offline -> Tab 3 retries Tab 1's draft while still offline ->
  // Tab 2's draft stays in UI
  {
    const { store } = fakeStore();
    const server = makeServer(["原标题", "原正文"]);
    const tab1 = makeTab(store, server), tab2 = makeTab(store, server);
    tab1.load(["原标题", "原正文"]);
    tab2.load(["原标题", "原正文"]);
    server.setOffline(true);
    tab1.edits.change(0, [0], "甲标签页打的字");
    await tab1.edits.settled();
    tab2.edits.change(0, [0], "乙标签页打的字");
    await tab2.edits.settled();

    const tab3 = makeTab(store, server);
    tab3.load(["原标题", "原正文"]);
    assert.equal(tab3.edits.unsaved.length, 2);
    const tab1Entry = tab3.edits.unsaved.find((u) => u.text === "甲标签页打的字")!;
    tab3.edits.retry(tab1Entry);
    await tab3.edits.settled();
    assert.equal(tab3.edits.unsaved.some((u) => u.text === "乙标签页打的字"), true, "R9-CE-2: failed retry must not erase Tab 2 draft from UI");
    assert.equal(tab3.edits.unsaved.length, 2);
  }

  // R9-CE-3: Two tabs edit the SAME spot offline -> Tab 3 reverts firstDraft back to original text ->
  // otherDraft stays in localStorage and UI
  {
    const { store } = fakeStore();
    const server = makeServer(["原标题", "原正文"]);
    const tab1 = makeTab(store, server), tab2 = makeTab(store, server);
    tab1.load(["原标题", "原正文"]);
    tab2.load(["原标题", "原正文"]);
    server.setOffline(true);
    tab1.edits.change(0, [0], "甲标签页打的字");
    await tab1.edits.settled();
    tab2.edits.change(0, [0], "乙标签页打的字");
    await tab2.edits.settled();

    const tab3 = makeTab(store, server);
    tab3.load(["原标题", "原正文"]);
    const firstDraft = tab3.edits.draftEntry(0)!;
    const otherDraft = tab3.edits.unsaved.find((u) => u.id !== firstDraft.id)!;
    tab3.edits.change(0, [0], "原标题", firstDraft.id);

    const storedAfter = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.equal(storedAfter.some((u) => u.id === otherDraft.id), true, "R9-CE-3: reverting one draft must not delete another tab's draft");
    assert.equal(tab3.edits.unsaved.some((u) => u.id === otherDraft.id), true, "R9-CE-3: other draft stays in UI");
  }
});

test("r9-2-ce-1, r9-2-ce-3, r9-2-ce-4: two tabs editing same draft never overwrite, uncopied gone draft is never auto-cleared, and concurrent retry never falsely marks gone", async () => {
  const fakeStore = () => {
    const items = new Map<string, string>();
    const store = {
      get length() { return items.size; },
      key: (i: number) => [...items.keys()][i] ?? null,
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
    };
    return { items, store };
  };
  const makeServer = (initialLines: string[]) => {
    let html = paragraphs(initialLines), version = "v1", mark = sha256(html), offline = false;
    let gate: { promise: Promise<void>; release: () => void } | null = null;
    return {
      get html() { return html; },
      get version() { return version; },
      get mark() { return mark; },
      setOffline(v: boolean) { offline = v; },
      holdNext() {
        let release!: () => void;
        const promise = new Promise<void>((r) => { release = r; });
        gate = { promise, release };
        return release;
      },
      async save(c: Change): Promise<Saved> {
        if (gate) {
          const g = gate;
          gate = null;
          await g.promise;
        }
        if (offline) return { ok: false, error: msg("text.offline") };
        if (c.base !== version) return { ok: false, error: msg("page.stale") };
        const res = replaceRun(html, c.run, c.was, c.text);
        if ("refused" in res) return { ok: false, error: msg("text.changed") };
        html = res.html;
        mark = sha256(html);
        version = idAfter(c, html);
        return { ok: true, versionId: version, mark };
      },
    };
  };
  const makeTab = (store: ReturnType<typeof fakeStore>["store"], server: ReturnType<typeof makeServer>) => {
    const persisted = new Map<string, { text: string; raw: string }>();
    let edits!: TextEdits;
    const remember = () => {
      let ok = true;
      for (const entry of edits.left()) {
        const raw = JSON.stringify(entry);
        const prev = persisted.get(entry.id);
        if (prev && prev.raw === raw) continue;
        const textChanged = !prev || prev.text !== entry.text;
        if (keepUnsentEntry(() => store, "u1", "d1", "page-text", entry.id, entry, !textChanged)) {
          persisted.set(entry.id, { text: entry.text, raw });
        } else {
          ok = false;
        }
      }
      return ok;
    };
    edits = new TextEdits({
      save: (c) => server.save(c),
      show: () => {},
      changed: remember,
      stored: () => {},
      refused: () => {},
      resolved: (entry) => {
        dropUnsentEntry(() => store, "u1", "d1", "page-text", entry.id, entry.text);
        persisted.delete(entry.id);
      },
    }, 5000);
    return {
      edits,
      load(texts: string[]) {
        edits.loaded(server.version, texts, server.mark);
        const entries = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
        for (const e of entries) persisted.set(e.id, { text: e.text, raw: JSON.stringify(e) });
        edits.bringBack(entries);
      },
    };
  };

  // NEW-CE-1: Two tabs open the SAME existing draft offline, type DIFFERENT words, and both submit -> BOTH kept, neither overwrites the other
  {
    const { store } = fakeStore();
    const server = makeServer(["原标题", "原正文"]);
    server.setOffline(true);

    const tab0 = makeTab(store, server);
    tab0.load(["原标题", "原正文"]);
    tab0.edits.change(0, [0], "初始草稿");
    await tab0.edits.settled();

    const tabA = makeTab(store, server);
    tabA.load(["原标题", "原正文"]);
    const tabB = makeTab(store, server);
    tabB.load(["原标题", "原正文"]);

    const draftInA = tabA.edits.draftEntry(0)!;
    const draftInB = tabB.edits.draftEntry(0)!;
    assert.equal(draftInA.id, draftInB.id);

    tabA.edits.change(0, [0], "甲新改的字", draftInA.id);
    await tabA.edits.settled();
    tabB.edits.change(0, [0], "乙新改的字", draftInB.id);
    await tabB.edits.settled();

    const stored = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    const texts = stored.map((e) => e.text);
    assert.equal(
      texts.includes("甲新改的字") && texts.includes("乙新改的字"),
      true,
      `NEW-CE-1: both submitted edits must survive in localStorage, got ${JSON.stringify(texts)}`,
    );
  }

  // NEW-CE-4: In-flight retry of draft 1 fails -> clicking Retry on draft 2 while draft 1 is in-flight MUST NOT permanently mark draft 2 gone
  {
    const { store } = fakeStore();
    const server = makeServer(["原标题", "原正文"]);
    server.setOffline(true);

    const t1 = makeTab(store, server), t2 = makeTab(store, server);
    t1.load(["原标题", "原正文"]);
    t2.load(["原标题", "原正文"]);
    t1.edits.change(0, [0], "甲草稿");
    await t1.edits.settled();
    t2.edits.change(0, [0], "乙草稿");
    await t2.edits.settled();

    const tab3 = makeTab(store, server);
    tab3.load(["原标题", "原正文"]);
    const d1 = tab3.edits.unsaved.find((u) => u.text === "甲草稿")!;
    const d2 = tab3.edits.unsaved.find((u) => u.text === "乙草稿")!;

    const release = server.holdNext();
    assert.equal(tab3.edits.retry(d1), true);
    const d2RetryResult = tab3.edits.retry(d2);
    release();
    await tab3.edits.settled();

    assert.equal(server.version, "v1");
    const d2After = tab3.edits.unsaved.find((u) => u.id === d2.id)!;
    assert.equal(d2RetryResult, false, "NEW-CE-4: d2 retry returns false while d1 is in-flight");
    assert.equal(d2After.gone, undefined, "NEW-CE-4: server never changed; d2 must NOT be permanently marked gone");
  }

  // Item #3: Saving identical text somewhere MUST NOT delete an uncopied gone draft
  {
    const { store } = fakeStore();
    const server = makeServer(["按钮一", "按钮二"]);
    const goneDraft: Unsaved = {
      id: "other-tab-gone-1",
      version: "v0",
      run: 1,
      siblings: [1],
      was: "旧按钮二",
      text: "确认",
      why: msg("page.stale"),
      before: "old-mark",
      gone: true,
    };
    keepUnsentEntry(() => store, "u1", "d1", "page-text", goneDraft.id, goneDraft);

    const tab2 = makeTab(store, server);
    tab2.load(["按钮一", "按钮二"]);
    tab2.edits.change(0, [0], "确认");
    await tab2.edits.settled();

    const remaining = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
    assert.equal(remaining.length, 1, "Item #3: uncopied gone draft must NOT be deleted when another spot saves identical text");
    assert.equal(remaining[0].id, "other-tab-gone-1");
  }
});

test("r9-2 mutation guards (text-edits): revert specific 2nd draft, moveOn skips gone, left dedups goingIds, pasted requires gone+copied, and full storage keeps old draft", async () => {
  const html = paragraphs(["Oak", "Pine"]);
  const mark = sha256(html);

  // 1. text-edits.ts change() revert-to-original with explicit draftId deletes ONLY the 2nd draft, leaving the 1st draft intact
  {
    const resolved: string[] = [];
    const t = open(["Oak", "Pine"]);
    const d1: Unsaved = { id: "d1", version: "v1", run: 0, siblings: [0], was: "Oak", text: "First", why: msg("text.offline"), before: mark };
    const d2: Unsaved = { id: "d2", version: "v1", run: 0, siblings: [0], was: "Oak", text: "Second", why: msg("text.offline"), before: mark };
    t.edits.unsaved = [d1, d2];
    const tWithCb = new TextEdits({
      save: async () => ({ ok: false, error: msg("text.offline") }),
      show: () => {},
      changed: () => {},
      stored: () => {},
      refused: () => {},
      resolved: (e) => resolved.push(e.id),
    }, 5000);
    tWithCb.loaded("v1", ["Oak", "Pine"], mark);
    tWithCb.unsaved = [d1, d2];
    tWithCb.change(0, [0], "Oak", "d2");
    assert.deepEqual(tWithCb.unsaved.map((u) => u.id), ["d1"], "reverting d2 leaves d1 untouched");
    assert.deepEqual(resolved, ["d2"]);
  }

  // 2. text-edits.ts moveOn(): an already-gone entry with version === from must NOT have its version/before advanced
  {
    const t = open(["Oak", "Pine"]);
    const goneEntry: Unsaved = { id: "g-stay", version: "v1", run: 1, siblings: [1], was: "Pine", text: "OldPine", why: msg("page.stale"), before: mark, gone: true };
    t.edits.unsaved = [goneEntry];
    t.edits.change(0, [0], "Ash");
    await t.edits.settled();
    assert.equal(goneEntry.gone, true);
    assert.equal(goneEntry.version, "v1", "moveOn must skip already-gone entries");
    assert.equal(goneEntry.before, mark, "moveOn must not update before on already-gone entries");
  }

  // 3. text-edits.ts left(): !goingIds.has(u.id) prevents duplicate entries when an id is both in going and unsaved
  {
    const t = open(["Oak", "Pine"]);
    t.slow(true);
    t.edits.change(0, [0], "Ash", "dup-id");
    t.edits.unsaved = [{ id: "dup-id", version: "v1", run: 0, siblings: [0], was: "Oak", text: "Ash", why: msg("text.offline"), before: mark }];
    const ids = t.edits.left().map((u) => u.id);
    assert.equal(ids.filter((id) => id === "dup-id").length, 1, "left() must not emit duplicate id that is already in going");
    await tick();
    t.answer();
    await t.edits.settled();
  }

  // 4. text-edits.ts send() pasted: active (non-gone) draft that was clicked Copy must NOT be auto-cleared when another spot saves the same text;
  //    gone draft that WAS clicked Copy IS cleared; gone draft NOT clicked Copy is NOT cleared
  {
    const t = open(["Oak", "Pine"]);
    const activeCopied: Unsaved = { id: "act-1", version: "v1", run: 1, siblings: [1], was: "Pine", text: "Same", why: msg("text.offline"), before: mark };
    const goneCopied: Unsaved = { id: "gone-c", version: "v0", run: 1, siblings: [1], was: "Old", text: "Same", why: msg("page.stale"), before: "old", gone: true };
    const goneUncopied: Unsaved = { id: "gone-u", version: "v0", run: 1, siblings: [1], was: "Old", text: "Same", why: msg("page.stale"), before: "old", gone: true };
    t.edits.unsaved = [activeCopied, goneUncopied, goneCopied];
    t.edits.markCopied(activeCopied);
    t.edits.markCopied(goneCopied);
    t.edits.change(0, [0], "Same");
    await t.edits.settled();
    const remainingIds = t.edits.unsaved.map((u) => u.id);
    assert.equal(remainingIds.includes("act-1"), true, "non-gone draft must never be cleared by pasted even if copied");
    assert.equal(remainingIds.includes("gone-u"), true, "uncopied gone draft must never be cleared by pasted");
    assert.equal(remainingIds.includes("gone-c"), false, "copied gone draft is cleared once identical text is saved");
  }

  // 5. New guard: when storage is full (changed() returns false), editing or keeping an existing draft MUST NOT drop the old draft
  {
    const resolved: string[] = [];
    let full = false;
    const edits = new TextEdits({
      save: async () => ({ ok: false, error: msg("text.offline") }),
      show: () => {},
      changed: () => !full,
      stored: () => {},
      refused: () => {},
      resolved: (e) => resolved.push(e.id),
    }, 5000);
    edits.loaded("v1", ["Oak", "Pine"], mark);
    edits.change(0, [0], "Draft1");
    await edits.settled();
    const d1 = edits.unsaved[0];
    full = true;
    edits.change(0, [0], "Draft2", d1.id);
    await edits.settled();
    assert.equal(edits.unsaved.some((u) => u.id === d1.id), true, "change() must keep old draft when persistence of new draft fails");
    assert.equal(edits.unsaved.find((u) => u.id === d1.id)?.text, "Draft1", "change() must not overwrite old draft's text in place when storage is full");
    assert.equal(resolved.includes(d1.id), false, "change() must not resolve/drop old draft on storage failure");

    edits.keep(0, [0], "Draft3", msg("text.left"), d1.id);
    assert.equal(edits.unsaved.some((u) => u.id === d1.id), true, "keep() must keep old draft when persistence of new draft fails");
    assert.equal(edits.unsaved.find((u) => u.id === d1.id)?.text, "Draft1", "keep() must not overwrite old draft's text in place when storage is full");
    assert.equal(resolved.includes(d1.id), false, "keep() must not resolve/drop old draft on storage failure");
  }
});

test("r9-2 8x8 two-tab matrix on the same draft: all 64 pairs never lose words, never write to wrong spot, and never resurrect discarded drafts", async () => {
  type Action = "submit_new" | "typing_halfway" | "retry_ok" | "retry_fail" | "discard" | "revert" | "escape" | "close_crash";
  const ACTIONS: Action[] = ["submit_new", "typing_halfway", "retry_ok", "retry_fail", "discard", "revert", "escape", "close_crash"];

  for (const actA of ACTIONS) {
    for (const actB of ACTIONS) {
      const items = new Map<string, string>();
      const store = {
        get length() { return items.size; },
        key: (i: number) => [...items.keys()][i] ?? null,
        getItem: (k: string) => items.get(k) ?? null,
        setItem: (k: string, v: string) => void items.set(k, v),
        removeItem: (k: string) => void items.delete(k),
      };
      let html = paragraphs(["原标题", "原正文"]), version = "v1", mark = sha256(html), offline = true;
      const save = async (c: Change): Promise<Saved> => {
        if (offline) return { ok: false, error: msg("text.offline") };
        if (c.base !== version) return { ok: false, error: msg("page.stale") };
        const res = replaceRun(html, c.run, c.was, c.text);
        if ("refused" in res) return { ok: false, error: msg("text.changed") };
        html = res.html;
        mark = sha256(html);
        version = idAfter(c, html);
        return { ok: true, versionId: version, mark };
      };
      const makeTab = () => {
        const persisted = new Map<string, { text: string; raw: string }>();
        let edits!: TextEdits;
        const forget = (id: string, ifText?: string) => {
          dropUnsentEntry(() => store, "u1", "d1", "page-text", id, ifText);
          persisted.delete(id);
        };
        const remember = (box?: { run: number; siblings: number[]; typed: string; draftId?: string }) => {
          let ok = true;
          for (const entry of edits.left(box)) {
            const raw = JSON.stringify(entry);
            const prev = persisted.get(entry.id);
            if (prev && prev.raw === raw) continue;
            const textChanged = !prev || prev.text !== entry.text;
            if (keepUnsentEntry(() => store, "u1", "d1", "page-text", entry.id, entry, !textChanged, prev?.text)) {
              persisted.set(entry.id, { text: entry.text, raw });
            } else ok = false;
          }
          return ok;
        };
        edits = new TextEdits({
          save,
          show: () => {},
          changed: () => remember(),
          stored: () => {},
          refused: () => {},
          resolved: (e) => forget(e.id, e.text),
        }, 5000);
        edits.loaded(version, ["原标题", "原正文"], mark);
        const loaded = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
        for (const e of loaded) persisted.set(e.id, { text: e.text, raw: JSON.stringify(e) });
        edits.bringBack(loaded);
        return { edits, remember, forget };
      };

      // Seed shared draft d0 offline
      const seed = makeTab();
      seed.edits.change(0, [0], "初始草稿");
      await seed.edits.settled();
      const [d0] = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);

      const tabA = makeTab();
      const tabB = makeTab();

      const runAction = async (tab: ReturnType<typeof makeTab>, action: Action, tag: string) => {
        const entry = tab.edits.unsaved.find((u) => u.id === d0.id);
        const typingId = `typing-${tag}`;
        if (action === "submit_new") {
          offline = true;
          tab.remember({ run: 0, siblings: [0], typed: `${tag}新字`, draftId: typingId });
          tab.edits.change(0, [0], `${tag}新字`, d0.id);
          tab.forget(typingId);
          await tab.edits.settled();
        } else if (action === "typing_halfway") {
          offline = true;
          tab.remember({ run: 0, siblings: [0], typed: `${tag}半截字`, draftId: typingId });
        } else if (action === "retry_ok") {
          offline = false;
          if (entry) {
            tab.edits.retry(entry);
            await tab.edits.settled();
          }
        } else if (action === "retry_fail") {
          offline = true;
          if (entry) {
            tab.edits.retry(entry);
            await tab.edits.settled();
          }
        } else if (action === "discard") {
          if (entry) tab.edits.drop(entry);
        } else if (action === "revert") {
          tab.edits.change(0, [0], "原标题", d0.id);
        } else if (action === "escape") {
          tab.remember({ run: 0, siblings: [0], typed: `${tag}取消字`, draftId: typingId });
          tab.forget(typingId);
        } else if (action === "close_crash") {
          // Crash or close without discarding: leaves storage untouched
        }
      };

      await runAction(tabA, actA, "甲");
      await runAction(tabB, actB, "乙");

      const stored = readUnsentEntries(() => store, "u1", "d1", "page-text", readUnsentWord);
      const storedTexts = stored.map((e) => e.text);
      const label = `${actA} x ${actB}`;

      // 1. Neither tab's submitted new words or halfway-typed words may ever be lost
      if (actA === "submit_new") assert.equal(storedTexts.includes("甲新字"), true, `${label}: Tab A submitted words lost`);
      if (actB === "submit_new") assert.equal(storedTexts.includes("乙新字"), true, `${label}: Tab B submitted words lost`);
      if (actA === "typing_halfway") assert.equal(storedTexts.includes("甲半截字"), true, `${label}: Tab A halfway words lost`);
      if (actB === "typing_halfway") assert.equal(storedTexts.includes("乙半截字"), true, `${label}: Tab B halfway words lost`);

      // 2. Escaped temporary text must never remain
      assert.equal(storedTexts.includes("甲取消字"), false, `${label}: Tab A escaped text leaked`);
      assert.equal(storedTexts.includes("乙取消字"), false, `${label}: Tab B escaped text leaked`);

      // 3. Once d0 is deleted by discard/revert/submit_new/retry_ok, it must NEVER be resurrected by the other tab
      const d0DeletedBy = (a: Action) => a === "discard" || a === "revert" || a === "submit_new" || a === "retry_ok";
      if (d0DeletedBy(actA) || d0DeletedBy(actB)) {
        assert.equal(stored.some((e) => e.id === d0.id), false, `${label}: deleted d0 was resurrected!`);
      } else {
        // Neither tab deleted d0 -> d0 must still exist
        assert.equal(stored.some((e) => e.id === d0.id), true, `${label}: untouched d0 was lost!`);
      }

      // 4. Server HTML is never corrupted: run 1 ("原正文") is never overwritten, and run 0 is only "原标题" or "初始草稿" (if retry_ok ran)
      assert.equal(html.includes("<p>原正文</p>"), true, `${label}: run 1 corrupted`);
      if (actA === "retry_ok" || actB === "retry_ok") {
        assert.equal(html.includes("<p>初始草稿</p>"), true, `${label}: retry_ok should save 初始草稿 to server`);
      } else {
        assert.equal(html.includes("<p>原标题</p>"), true, `${label}: server should remain unchanged`);
      }
    }
  }
});


