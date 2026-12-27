import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictText, editOver, madeFrom, mergeDrafts } from "./merge-draft";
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

/** The text with the edit in it; null when the person is to be asked. */
const put = (before: string, after: string, now: string) => { const edited = editOver(before, after, now); return "merged" in edited ? edited.merged : null; };

test("an edit made in a page that shows an older text goes into the newer one, and nothing of either is lost", () => {
  const typed = deck(["# 一", "## 二甲", "## 三"]);
  for (const [what, now, want] of [
    ["the same text", BASE, ["# 一", "## 二甲", "## 三"]],
    ["another slide changed", ["# 一乙", "## 二", "## 三丙"], ["# 一乙", "## 二甲", "## 三丙"]],
    ["slides added on both sides", ["# 零", "# 一", "## 二", "## 三", "## 四"], ["# 零", "# 一", "## 二甲", "## 三", "## 四"]],
    ["that slide changed too, elsewhere in it", ["# 一", "## 二\n\n新", "## 三"], ["# 一", "## 二甲\n\n新", "## 三"]],
  ] as [string, string[], string[]][]) assert.equal(put(deck(BASE), typed, deck(now)), deck(want), what);
  assert.equal(put(deck(BASE), typed, deck(["# 一乙", ...BASE.slice(1)], FRONT)), deck(["# 一乙", "## 二甲", "## 三"], FRONT));
});

const list = (lines: string[]) => deck([lines.join("\n\n"), "## 尾"]);
/** Types `steps` in the page that goes on showing its own text, over what somebody else made of the slide. Null once the person is asked. */
const typing = (page: (middle: string[]) => string[], steps: string[][], was: string[], now: string) => {
  let before = list(page(was));
  for (const step of steps) {
    const after = list(page(step)), next = put(before, after, now);
    if (next === null) return null;
    [before, now] = [after, next];
  }
  return now;
};

test("somebody changed the slide above and below the line that is edited: the edit stays in that line", () => {
  const page = (middle: string[]) => ["# 标题", ...middle, "- 末尾"], theirs = (middle: string[]) => list(["# 标题改", ...middle, "- 末尾改"]);
  for (const [what, steps] of [
    ["typing", [["- 中间一"], ["- 中间一二"], ["- 中间一二三"]]],
    ["a letter taken out", [["- 中"]]],
    ["another word in its place", [["- 新"], ["- 新字"]]],
    ["a line added", [["- 中间", "- 新"], ["- 中间", "- 新字"]]],
    ["the line taken out", [[]]],
    ["the line made into two", [["- 中", "- 间"]]],
  ] as [string, string[][]][]) assert.equal(typing(page, steps, ["- 中间"], theirs(["- 中间"])), theirs(steps.at(-1)!), what);
});

test("somebody changed the very line that is edited: both are kept where that is certain, else the person is asked", () => {
  const page = (middle: string[]) => ["# 标题", ...middle, "- 末尾"], theirs = (line: string) => list(["# 标题改", line, "- 末尾改"]);
  assert.equal(typing(page, [["- 三台设备报价一"], ["- 三台设备报价一二"]], ["- 三台设备报价"], theirs("- 五台设备报价")), theirs("- 五台设备报价一二"));
  for (const [what, was, steps, line] of [
    ["other words there", "- 中间", [["- 中间一"]], "- 完全不同"],
    ["the words that are taken out", "- 三台设备报价", [["- 设备报价"]], "- 五台设备报价"],
    ["the line taken out", "- 三台设备报价", [[]], "- 五台设备报价"],
  ] as [string, string, string[][], string][]) assert.equal(typing(page, steps, [was], theirs(line)), null, what);
});

test("what cannot be put together is for the person to decide, and either answer leaves the rest of both", () => {
  const before = deck(["# 一", "## 二", "## 三"]), theirs = deck(["# 一改", "## 贰", "## 三"]), edited = editOver(before, deck(["# 一", "## 二甲", "## 三"]), theirs);
  assert.ok("mine" in edited);
  assert.equal(edited.mine, deck(["# 一改", "## 二甲", "## 三"]));
  const base = madeFrom(theirs, edited);
  assert.deepEqual(mergeDrafts(base, edited.mine, theirs), { conflict: { slides: [1] } });
  assert.deepEqual(mergeDrafts(base, edited.mine, theirs, "mine"), { merged: edited.mine });
  assert.deepEqual(mergeDrafts(base, edited.mine, theirs, "theirs"), { merged: theirs });
});

for (const [name, alike] of [["", false], [", also where lines are the same", true]] as const) test(`3000 random slides, one line edited letter by letter while somebody changes others${name}`, () => {
  const roll = dice(alike ? 31 : 30);
  let asked = 0;
  for (let round = 0; round < 3000; round++) {
    const word = (i: number) => (alike ? `- ${"甲乙丙"[roll(3)]}` : `- 第${i}条`);
    const was = Array.from({ length: 2 + roll(6) }, (_, i) => word(i)), at = roll(was.length);
    // what somebody else makes of every other line, and puts between them
    const more = () => (roll(4) ? [] : [alike ? word(0) : `- 添${round}-${roll(1e6)}`]);
    const above = was.slice(0, at).flatMap((l) => [...more(), ...[[l], [l], [], [`${l}改`], [`- 换${roll(1e6)}`]][roll(5)]]).concat(more());
    const below = more().concat(was.slice(at + 1).flatMap((l) => [...[[l], [l], [], [`- 前${l.slice(2)}`], [`- 换${roll(1e6)}`]][roll(5)], ...more()]));
    const line = was[at], steps: string[][] = [];
    const how = roll(5);
    if (how === 0) for (const n of [1, 2, 3]) steps.push([line + "一二三".slice(0, n)]);
    if (how === 1) for (const n of [1, 2]) steps.push([line.slice(0, -n)].map((l) => l.trimEnd()));
    if (how === 2) for (const n of [1, 2]) steps.push([`- ${"新字".slice(0, n)}`]);
    if (how === 3) for (const n of [1, 2]) steps.push([line, `- ${"新加".slice(0, n)}`]);
    if (how === 4) steps.push([]);
    const page = (middle: string[]) => ["# 标题", ...was.slice(0, at), ...middle, ...was.slice(at + 1), "末段"];
    const theirs = (middle: string[]) => list(["# 标题", ...above, ...middle, ...below, "末段"]);
    const got = typing(page, steps, [line], theirs([line]));
    if (got === null) asked++;
    // lines that say the same cannot be told apart, so any of them may be the one: what counts is which lines there are
    else if (alike) assert.deepEqual(got.split("\n").sort(), theirs(steps.at(-1)!).split("\n").sort(), `round ${round}, ${how}`);
    else assert.equal(got, theirs(steps.at(-1)!), `round ${round}, ${how}`);
  }
  assert.ok(alike ? asked < 1500 : asked === 0, `asked ${asked} times`);
});
