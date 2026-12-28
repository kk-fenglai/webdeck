import { test } from "node:test";
import assert from "node:assert/strict";
import { msg } from "@/lib/i18n/errors";
import { readSpot } from "./text-messages";
import { TextEdits, type Change, type Saved, type Shown } from "./text-edits";

/** A server with one page, that takes its time. */
function open(texts = ["Oak", "Pine", "Oak"]) {
  const sent: Change[] = [], shown: Shown[] = [], stored: string[] = [], held: (() => void)[] = [];
  let refuse: Saved | null = null, slow = false, n = 1;
  const server = [...texts];
  const edits = new TextEdits({
    save: async (c) => {
      sent.push(c);
      if (slow) await new Promise<void>((r) => held.push(r));
      if (refuse) return refuse;
      assert.equal(c.base, `v${n}`);
      assert.equal(server[c.run], c.was);
      server[c.run] = c.text;
      return { ok: true, versionId: `v${++n}` };
    },
    show: (s) => shown.push(s), changed: () => {}, stored: (v) => stored.push(v), refused: () => {},
  });
  edits.loaded("v1", texts);
  return { edits, sent, shown, stored, server, refuse: (r: Saved | null) => { refuse = r; }, slow: (on: boolean) => { slow = on; }, answer: () => held.shift()!() };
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
    t.edits.loaded("v1", now);
    t.server.splice(0, 9, ...now);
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

test("words that were left behind come back unless the server has them", () => {
  const t = open(["Oak", "Elm"]);
  const entry = (run: number, was: string, text: string) => ({ run, siblings: [run], was, text, why: msg("text.left") });
  t.edits.bringBack([entry(0, "Oak", "Ash"), entry(1, "Pine", "Elm")]);
  assert.deepEqual(t.edits.unsaved.map((u) => u.text), ["Ash"]);
});
