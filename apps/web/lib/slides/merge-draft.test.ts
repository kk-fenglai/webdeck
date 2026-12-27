import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictText, editOver, mergeDrafts } from "./merge-draft";
import { reportSlides } from "./turn";

const deck = (slides: string[], front = "") => `${front}${slides.join("\n\n---\n\n")}\n`;
const BASE = ["# 一", "## 二", "## 三"];
const FRONT = "---\ntitle: 报价\n---\n";

test("changes to different slides are put together; the same change made twice counts once", () => {
  assert.deepEqual(mergeDrafts(deck(BASE), deck(["# 一甲", "## 二", "## 三"]), deck(["# 一", "## 二", "## 三乙"])), { merged: deck(["# 一甲", "## 二", "## 三乙"]) });
  assert.deepEqual(mergeDrafts(deck(BASE), deck(["# 一", "## 同", "## 三"]), deck(["# 一", "## 同", "## 三乙"])), { merged: deck(["# 一", "## 同", "## 三乙"]) });
  assert.deepEqual(mergeDrafts(deck(BASE), deck(BASE), deck(["# 一"])), { merged: deck(["# 一"]) });
});

test("the same slide changed by both, or a slide added or removed, is for the person to decide", () => {
  const mine = deck(["# 一甲", "## 二", "## 三"]);
  assert.deepEqual(mergeDrafts(deck(BASE), mine, deck(["# 一乙", "## 二", "## 三"])), { conflict: { slides: [0] } });
  assert.deepEqual(mergeDrafts(deck(BASE), mine, deck(["# 一", "## 二"])), { conflict: { slides: null } });
  assert.deepEqual(mergeDrafts(deck(BASE), mine, deck([...BASE, "## 四"])), { conflict: { slides: null } });
  assert.equal(conflictText(mine, { slides: [0] }), "# 一甲");
  assert.equal(conflictText(mine, { slides: null }), mine);
});

test("once decided, that side wins where both changed, and every other change stays", () => {
  const mine = deck(["# 一甲", "## 二甲", "## 三"]), theirs = deck(["# 一乙", "## 二", "## 三乙"]);
  assert.deepEqual(mergeDrafts(deck(BASE), mine, theirs, "mine"), { merged: deck(["# 一甲", "## 二甲", "## 三乙"]) });
  assert.deepEqual(mergeDrafts(deck(BASE), mine, theirs, "theirs"), { merged: deck(["# 一乙", "## 二甲", "## 三乙"]) });
});

test("the settings above the slides are merged like a slide of their own", () => {
  const other = "---\ntitle: 新报价\n---\n";
  assert.deepEqual(mergeDrafts(deck(BASE, FRONT), deck(["# 一甲", "## 二", "## 三"], FRONT), deck(BASE, other)), { merged: deck(["# 一甲", "## 二", "## 三"], other) });
  assert.deepEqual(mergeDrafts(deck(BASE, FRONT), deck(BASE, "---\ntitle: 甲\n---\n"), deck(BASE, other)), { conflict: { slides: null } });
});

test("a code block left open in one slide is no reason to ask about another, and is closed so that it stays in its slide", () => {
  const open = "# 一\n\n```\n没有关上";
  for (const [base, mine, theirs] of [
    [BASE, [open, "## 二", "## 三"], ["# 一", "## 二", "## 三乙"]],
    [BASE, ["# 一", "## 二", "## 三乙"], [open, "## 二", "## 三"]],
    [[open, "## 二", "## 三"], [open, "## 二甲", "## 三"], [open, "## 二", "## 三乙"]],
  ]) {
    const r = mergeDrafts(deck(base), deck(mine), deck(theirs));
    assert.ok("merged" in r, JSON.stringify(r));
    const slides = reportSlides(r.merged);
    assert.equal(slides.length, 3);
    assert.ok(slides[0].startsWith(open));
    assert.equal(slides[1], mine[1]);
    assert.equal(slides[2], "## 三乙");
    // what was put together and saved is not another person's change the next time
    assert.deepEqual(mergeDrafts(r.merged, r.merged.replace("## 三乙", "## 三丙"), r.merged), { merged: r.merged.replace("## 三乙", "## 三丙") });
  }
});

/** The same numbers on every run, so that a failure can be looked at again. */
function dice(seed: number) {
  let x = seed;
  return (n: number) => {
    x = (x + 0x6d2b79f5) | 0;
    let y = Math.imul(x ^ (x >>> 15), 1 | x);
    y = (y + Math.imul(y ^ (y >>> 7), 61 | y)) ^ y;
    return ((y ^ (y >>> 14)) >>> 0) % n;
  };
}

test("5000 random decks changed by two people: every change is there, no slide is missing or extra, and only the same slide asks", () => {
  const roll = dice(20261223);
  const BODIES = ["正文", "- 甲\n- 乙", "```js\nconst a = 1;\n---\n```", "| a | b |\n|---|---|\n| 1 | 2 |", "价格 {{v:price}}", "> 引用\n\n第二段", "<!-- notes: 说慢一点 -->\n\n文字", "**粗** $& \\1"];
  let together = 0, asked = 0;
  for (let round = 0; round < 5000; round++) {
    const slides = Array.from({ length: 1 + roll(8) }, (_, i) => `## ${round}-${i}\n\n${BODIES[roll(BODIES.length)]}`);
    const front = roll(3) ? "" : FRONT;
    const change = (who: string) => slides.map((s, i) => (roll(3) ? s : roll(4) ? `${s}\n\n${who}${i}：\n\n${BODIES[roll(BODIES.length)]}` : `# ${who}${i}`));
    const mine = change("甲"), theirs = change("乙");
    if (!roll(10)) theirs[0] = mine[0];
    const both = slides.flatMap((s, i) => (mine[i] !== s && theirs[i] !== s && mine[i] !== theirs[i] ? [i] : []));
    const wanted = (side: string[]) => slides.map((s, i) => (both.includes(i) ? side[i] : mine[i] !== s ? mine[i] : theirs[i]));
    const text = [slides, mine, theirs].map((x) => deck(x, front));
    const r = mergeDrafts(text[0], text[1], text[2]);
    if (both.length) {
      asked++;
      assert.deepEqual(r, { conflict: { slides: both } }, `round ${round}`);
    } else {
      together++;
      assert.deepEqual(r, { merged: deck(wanted(mine), front) }, `round ${round}`);
    }
    for (const [prefer, side] of [["mine", mine], ["theirs", theirs]] as const) {
      const decided = mergeDrafts(text[0], text[1], text[2], prefer);
      assert.ok("merged" in decided);
      assert.deepEqual(reportSlides(decided.merged), wanted(side), `round ${round}, ${prefer}`);
    }
  }
  assert.ok(together > 1000 && asked > 1000, `${together} put together, ${asked} asked`);
});

test("2000 random decks where one side adds or removes a slide are never put together by guessing", () => {
  const roll = dice(7);
  for (let round = 0; round < 2000; round++) {
    const slides = Array.from({ length: 2 + roll(6) }, (_, i) => `## ${round}-${i}`);
    const at = roll(slides.length);
    const mine = slides.map((s, i) => (i === at ? `${s} 甲` : s));
    const theirs = [...slides];
    if (roll(2)) theirs.splice(roll(theirs.length + 1), 0, "## 新"); else theirs.splice(roll(theirs.length), 1);
    const [b, m, t] = [slides, mine, theirs].map((x) => deck(x));
    assert.deepEqual(mergeDrafts(b, m, t), { conflict: { slides: null } }, `round ${round}`);
    assert.deepEqual(mergeDrafts(b, m, t, "mine"), { merged: m });
    assert.deepEqual(mergeDrafts(b, m, t, "theirs"), { merged: t });
  }
});

test("an edit made in a page that shows an older text goes into the newer one, and nothing of either is lost", () => {
  const typed = deck(["# 一", "## 二甲", "## 三"]);
  for (const [what, now, want] of [
    ["the same text", BASE, ["# 一", "## 二甲", "## 三"]],
    ["another slide changed", ["# 一乙", "## 二", "## 三丙"], ["# 一乙", "## 二甲", "## 三丙"]],
    ["slides added on both sides", ["# 零", "# 一", "## 二", "## 三", "## 四"], ["# 零", "# 一", "## 二甲", "## 三", "## 四"]],
    ["that slide changed too, elsewhere in it", ["# 一", "## 二\n\n新", "## 三"], ["# 一", "## 二甲\n\n新", "## 三"]],
    ["the very words changed too", ["# 一", "## 贰", "## 三"], ["# 一", "## 贰甲", "## 三"]],
  ] as [string, string[], string[]][]) assert.deepEqual(reportSlides(editOver(deck(BASE), typed, deck(now))), want, what);
  assert.equal(editOver(deck(BASE), typed, deck(["# 一乙", ...BASE.slice(1)], FRONT)), deck(["# 一乙", "## 二甲", "## 三"], FRONT));
});
