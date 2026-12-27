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
const put = (before: string, after: string, now: string) => {
  const edited = editOver(before, after, now);
  if ("merged" in edited) return edited.merged;
  // both wrote the same: nothing to ask
  if (edited.mine !== now) assert.ok("conflict" in mergeDrafts(madeFrom(now, edited), edited.mine, now), "nobody is asked");
  return null;
};

test("an edit made in a page that shows an older text goes into the newer one, and nothing of either is lost", () => {
  const typed = deck(["# 一", "## 二甲", "## 三"]);
  for (const [what, now, want] of [
    ["the same text", BASE, ["# 一", "## 二甲", "## 三"]],
    ["another slide changed", ["# 一乙", "## 二", "## 三丙"], ["# 一乙", "## 二甲", "## 三丙"]],
    ["slides added on both sides", ["# 零", "# 一", "## 二", "## 三", "## 四"], ["# 零", "# 一", "## 二甲", "## 三", "## 四"]],
  ] as [string, string[], string[]][]) assert.equal(put(deck(BASE), typed, deck(now)), deck(want), what);
  assert.equal(put(deck(BASE), deck(BASE), deck(["# 一", "## 二", "## 全新"])), deck(["# 一", "## 二", "## 全新"]), "nothing was edited");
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

const EDITS: [string, string[][]][] = [
  ["typing", [["- 中间一"], ["- 中间一二"], ["- 中间一二三"]]],
  ["a letter taken out", [["- 中"]]],
  ["another word in its place", [["- 新"], ["- 新字"]]],
  ["a line added", [["- 中间", "- 新"], ["- 中间", "- 新字"]]],
  ["the line taken out", [[]]],
  ["the line made into two", [["- 中", "- 间"]]],
];
test("somebody changed the slide above and below, and the lines beside the edited one are as they were: the edit stays in its line", () => {
  const page = (middle: string[]) => ["# 标题", "- 上", ...middle, "- 下", "- 末尾"], theirs = (middle: string[]) => list(["# 全新", "另加一行", "- 上", ...middle, "- 下", "- 换掉了", "- 末尾"]);
  for (const [what, steps] of EDITS) assert.equal(typing(page, steps, ["- 中间"], theirs(["- 中间"])), theirs(steps.at(-1)!), what);
});

test("somebody changed the edited line or one beside it: the person is asked", () => {
  const page = (middle: string[]) => ["# 标题", ...middle, "- 末尾"];
  for (const [what, steps] of EDITS) for (const [where, now] of [
    // a new line is about the two it stands between
    ...(what === "a line added" ? [["the line below", ["# 标题", "- 中间", "- 末尾改"]]] : [["the line below", ["# 标题", "- 中间", "- 末尾改"]],
    ["the line above", ["# 标题改", "- 中间", "- 末尾"]],
    ["a line put above", ["# 标题", "- 加", "- 中间", "- 末尾"]]]),
    ["the line itself", ["# 标题", "- 中间改", "- 末尾"]],
    ["the line itself, gone", ["# 标题", "- 末尾"]],
  ] as [string, string[]][]) assert.equal(typing(page, steps, ["- 中间"], list(now)), null, `${what}, ${where}`);
  assert.equal(typing(page, [["- 中间一"]], ["- 中间"], list(["# 标题", "- 中间", "- 加", "- 末尾"])), null, "a line put below");
});

test("somebody wrote the same words in another place: the edit is not put there", () => {
  const TERMS = "，免费上门";
  for (const [what, page, now] of [
    ["one of two equal lines is changed, and another is added under a new heading", (l: string) => ["# 条款", "- 一年保修", l, "尾"], ["# 条款", "- 两年保修", "- 一年保修", "新增设备", "- 一年保修", "尾"]],
    ["the only line that says it is changed, and one that says it is added", (l: string) => ["设备A", l, "交货"], ["设备A", "- 三年保修", "新设备", "- 一年保修", "交货"]],
    ["the line goes, and another device gets it", (l: string) => ["设备A", l, "设备B", "- 两年保修", "尾"], ["设备A", "设备B", "- 一年保修", "尾"]],
    ["of two that say the same the other one now stands as this one did", (l: string) => ["甲", "- 一年保修", "乙", "丙", l, "乙"], ["丙", "- 一年保修", "乙", "丙改", "- 一年保修", "乙"]],
    ["one device goes, and the other gets its name", (l: string) => ["# 条款", "设备A", "- 一年保修", "设备B", l, "尾"], ["# 条款", "设备B", "- 一年保修", "尾"]],
    ["the line is changed to other words, and written again above them", (l: string) => ["# 条款", l, "尾"], ["# 条款", "- 一年保修", "- 终身维护", "尾"]],
  ] as [string, (l: string) => string[], string[]][]) assert.equal(put(list(page("- 一年保修")), list(page(`- 一年保修${TERMS}`)), list(now)), null, what);
});

test("a slide nobody touched takes an edit where it was made, also in one of its equal lines", () => {
  const page = (l: string) => ["# 条款", "- 一年保修", l, "- 一年保修", "尾"].join("\n\n"), mine = page("- 一年保修，免费上门");
  for (const now of [[page("- 一年保修"), "## 尾改"], ["## 新的一页", page("- 一年保修"), "## 尾改"]]) {
    const want = now.map((slide) => (slide === page("- 一年保修") ? mine : slide));
    assert.equal(put(deck([page("- 一年保修"), "## 尾"]), deck([mine, "## 尾"]), deck(now)), deck(want));
  }
});

test("a colleague changed this slide and the one beside it: the edit still goes where its lines are, and a --- ends its slide", () => {
  const slide = (title: string, middle: string, last: string) => [title, "甲", middle, last].join("\n\n");
  const was = deck([slide("# 一", "乙", "丙"), "## 二"]), theirs = [slide("# 新", "乙", "丙"), "## 二改"];
  assert.equal(put(was, deck([slide("# 一", "乙一", "丙"), "## 二"]), deck(theirs)), deck([slide("# 新", "乙一", "丙"), "## 二改"]));
  assert.equal(put(was, deck([slide("# 一", "乙", "丙一"), "## 二"]), deck(theirs)), deck([slide("# 新", "乙", "丙一"), "## 二改"]));
  assert.equal(put(was, deck([slide("# 一", "乙", "丙一"), "## 二"]), deck([slide("# 新", "乙", "丙\n\n丁"), "## 二改"])), null, "a line put below the last one");
});

test("two slides that say the same: an edit of one is never put into the other", () => {
  const was = ["## 报价", "## 中", "## 报价", "## 尾"], mine = was.with(2, "## 报价一");
  assert.equal(put(deck(was), deck(mine), deck(was.with(2, "## 报价\n\n同事"))), null, "somebody changed that slide");
  assert.equal(put(deck(was), deck(mine), deck(["## 报价", "## 中", "## 新", "## 尾"])), null, "that slide is another one now");
  assert.equal(put(deck(was), deck(mine), deck(was.with(3, "## 尾改"))), null, "nothing says which of the two it is");
  assert.equal(put(deck(was), deck(mine), deck(was.with(0, "## 报价改"))), deck(["## 报价改", "## 中", "## 报价一", "## 尾"]), "it is between two that nobody changed");
});

test("an edit that changes two slides at once goes into both, or the person is asked about the whole", () => {
  const two = deck(["# 一甲", "## 二甲", "## 三", "## 四"]), four = [...BASE, "## 四"];
  assert.equal(put(deck(four), two, deck(four.with(3, "## 四改"))), deck(["# 一甲", "## 二甲", "## 三", "## 四改"]));
  const now = deck(four.with(1, "## 二乙")), edited = editOver(deck(four), two, now);
  assert.ok("mine" in edited);
  assert.equal(edited.mine, two);
  assert.deepEqual(mergeDrafts(madeFrom(now, edited), edited.mine, now), { conflict: { slides: null } });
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

type Row = { id: number; text: string };
for (const [name, alike] of [["", false], [", with lines that say the same", true]] as const) test(`3000 random slides, one line edited letter by letter while somebody changes others${name}: it is that very line, or the person is asked`, () => {
  const roll = dice(alike ? 31 : 30);
  let asked = 0, unknown = 0;
  for (let round = 0; round < 3000; round++) {
    const word = () => (alike && roll(2) ? `- ${["一年保修", "现货", "含税"][roll(3)]}` : `- 第${roll(1e9)}条`);
    const was: Row[] = Array.from({ length: 4 + roll(5) }, (_, id) => ({ id, text: word() })), at = roll(was.length), line = was[at].text;
    let now = [...was];
    for (let n = 1 + roll(3); n; n--) {
      const i = roll(now.length), how = roll(4);
      if (how === 0) now = now.toSpliced(i, 0, { id: 100 + n, text: word() });
      else if (how === 1) now = now.with(i, { ...now[i], text: `${now[i].text}改` });
      else if (how === 2) now = now.with(i, { ...now[i], text: word() });
      else now = now.toSpliced(i, 1);
    }
    const steps = [["，免", "，免费"].map((more) => [line + more]), [[line.slice(0, -1)]], [[line, "- 加"], [line, "- 加上"]], [[]]][roll(4)];
    const page = (rows: Row[], middle: string[]) => ["# 标题", ...rows.flatMap((row) => (row.id === at ? middle : [row.text])), "末段"];
    const got = typing((middle) => page(was, middle), steps, [line], list(page(now, [now.find((row) => row.id === at)?.text ?? ""])));

    if (now.map((row) => row.text).join() === was.map((row) => row.text).join()) continue;
    const mine = now.findIndex((row) => row.id === at), there = now.filter((row) => row.text === line);
    const want = list(page(now, steps.at(-1)!));
    if (got === null) asked++;
    // taken out or changed, and written again between the same two lines: no text says so
    else if (got !== want && there.length === 1 && there[0].id !== at) unknown++;
    else assert.equal(got, want, `round ${round}`);
    // what nobody came near is never asked about
    const beside = (rows: Row[], i: number) => [rows[i - 1]?.id, rows[i]?.text, rows[i + 1]?.id, rows[i - 1]?.text, rows[i + 1]?.text].join();
    if (!alike && mine >= 0 && beside(now, mine) === beside(was, at)) assert.ok(got !== null, `asked in round ${round}`);
  }
  assert.ok(asked > 500 && asked < 2700 && unknown < 30, `asked ${asked} times, ${unknown} cannot be known`);
});
