// Page list reorder/delete/add + undo, AI current-page unlock + jump to added slide,
// and keeping the Advanced text box on the same slide when a colleague inserts a slide before it.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { ACCESS, openTab } from "./test-studio";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { decks, members, orgs, users } from "./db/schema";
import { reportUserMessage } from "./ai/slides";
import { markOf } from "./slides/draft";
import { mergeDrafts } from "./slides/merge-draft";
import { runTurn, type TurnIo } from "./slides/run-turn";
import { saveTurn } from "./slides/store";
import { ReportStreamParser } from "./slides/stream";
import { addedSlideIndex, reportSlides } from "./slides/turn";
import type { StreamEnd } from "./ai/slides";

const [A, B, C] = ["# 封面\n\n第一页内容", "## 报价方案\n\n- 型号 A", "## 付款方式\n\n30% 预付"];
const deck = (...slides: string[]) => `${slides.join("\n\n---\n\n")}\n`;

before(async () => {
  await migrated();
  await db.insert(users).values(["u1", "u2"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values(["u1", "u2"].map((userId) => ({ orgId: "org", userId, role: "admin" as const })));
});

let close = async () => {};

async function sits(lang: "zh" | "en" = "zh", { markdown = deck(A, B, C), search = "", level = "edit" as "view" | "edit" | "manage" } = {}) {
  await close();
  await db.delete(decks);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown, visibility: "org" });
  const tab = await openTab("slides", { markdown, access: { ...ACCESS, level } }, { lang, search });
  close = tab.leave;
  const saved = async () => (await db.select().from(decks).where(eq(decks.id, "d1")))[0].markdown;
  const stored = (want: string) => tab.does(async () => {
    let is = "";
    for (const end = Date.now() + 5000; (is = await saved()) !== want;) {
      assert.ok(Date.now() < end, `expected saved markdown to equal ${JSON.stringify(want)}, got ${JSON.stringify(is)}`);
      await new Promise((r) => setTimeout(r, 40));
    }
  });
  const colleague = async (next: string) => {
    const updatedAt = new Date();
    await db.update(decks).set({ markdown: next, updatedAt }).where(eq(decks.id, "d1"));
    Object.assign(tab.project, { markdown: next, changedAt: updatedAt.toISOString() });
    await tab.does(() => tab.router.refresh());
  };
  return { tab, saved, stored, colleague };
}

const at = (name: string, run: () => Promise<void>) => test(name, async () => { await actAs("u1", run); });
const hasButton = (tab: Awaited<ReturnType<typeof openTab>>, label: string) => {
  try { tab.button(label); return true; } catch { return false; }
};

// --- Task 1: Page list reorder / delete / add + undo + remove duplicates from Advanced ---

at("page list supports moving a slide up/down with undo and redo", async () => {
  const s = await sits("zh");
  // Move slide 2 (报价方案) up to slide 1
  await s.tab.press("上移第 2 页");
  await s.stored(deck(B, A, C));
  // Move slide 1 (报价方案) down back to slide 2
  await s.tab.press("下移第 1 页");
  await s.stored(deck(A, B, C));
  // Undo puts B back on top; redo puts A back on top
  await s.tab.press("撤销");
  await s.stored(deck(B, A, C));
  await s.tab.press("重做");
  await s.stored(deck(A, B, C));
});

at("page list supports deleting a slide (keeping at least 1) with undo, and Advanced has no duplicate Delete or Add button", async () => {
  const s = await sits("zh", { markdown: deck(A, B), search: "?tab=text" });
  // Advanced panel must not have duplicate "删除此页" or "--- 分页" button
  assert.equal(hasButton(s.tab, "删除此页"), false, "Advanced must not have duplicate 删除此页 button");
  assert.equal(hasButton(s.tab, "--- 分页"), false, "Advanced must not have duplicate --- 分页 button");

  // Delete slide 2 from the page list
  s.tab.replies.push(true);
  await s.tab.press("删除第 2 页");
  await s.stored(deck(A));

  // With only 1 slide left, delete button is disabled
  assert.equal(s.tab.attr("删除第 1 页", "disabled"), true, "cannot delete the last remaining slide");

  // Undo brings slide 2 back
  await s.tab.press("撤销");
  await s.stored(deck(A, B));
});

at("page list supports adding a slide with undo, selects the new slide, and hides actions for viewers", async () => {
  const s = await sits("zh");
  await s.tab.press("加一页");
  await s.stored(deck(A, B, C, "## 新页面"));
  assert.equal(s.tab.preview().current, 3, "newly added slide is selected");

  // Undo removes the added slide
  await s.tab.press("撤销");
  await s.stored(deck(A, B, C));

  // Viewer sees no page-list mutation buttons
  const viewer = await sits("zh", { level: "view" });
  assert.equal(hasButton(viewer.tab, "加一页"), false);
  assert.equal(hasButton(viewer.tab, "上移第 2 页"), false);
  assert.equal(hasButton(viewer.tab, "删除第 2 页"), false);
});

// --- Task 2: Remove AI current-page lock + preserve untouched slides + jump to added slide ---

at("selecting a slide does not show the AI current-page lock chip", async () => {
  const s = await sits("zh");
  await s.tab.pick("报价方案");
  assert.equal(s.tab.text().includes("正在改 第 2 页"), false, "AI current-page lock chip must be removed");
  assert.equal(hasButton(s.tab, "取消选择"), false, "clear-selection lock button must be removed");
});

test("AI prompt gives the full deck with current slide as context only, never locking to one slide", () => {
  const md = deck(A, B, C);
  const prompt = reportUserMessage({
    orgId: "org", deckId: "d1", userId: "u1", theme: "vault", lang: "zh-CN", page: true,
    author: { kind: "company", name: "Kaiyue" }, history: [], instruction: "在付款方式前面加一页，讲安装的四步",
    reply: { earlier: [], uiLang: "zh" }, markdown: md, data: { values: {}, charts: {} },
    slideIndex: 1, sources: [], knowledge: { cards: [], omitted: 0 },
  });
  assert.doesNotMatch(prompt, /Change only slide 2|Output exactly one <slide>/, "must not lock AI to one slide");
  assert.match(prompt, /# 封面/, "full deck includes slide 1");
  assert.match(prompt, /## 付款方式/, "full deck includes slide 3");
  assert.match(prompt, /viewing slide 2/i, "mentions slide 2 as viewing context");
});

test("targeted <slide replace=\"N\"> edits only that slide and leaves untouched slides byte-for-byte identical", async () => {
  const parser = new ReportStreamParser();
  const events = [
    ...parser.push('<data>{"values":[],"charts":[]}</data><slide replace="2">\n## 报价方案（更新）\n\n- 型号 B\n</slide><reply-lang>zh-CN</reply-lang><reply>已更新第 2 页</reply>'),
    ...parser.end(),
  ];
  const slideEv = events.find((e) => e.type === "slide");
  assert.ok(slideEv && slideEv.type === "slide");
  assert.equal((slideEv as { replace?: number }).replace, 1, "replace='2' maps to 0-based index 1");

  const [org] = await db.select().from(orgs);
  await db.delete(decks);
  const [row] = await db.insert(decks).values({ id: "d-replace", orgId: "org", ownerId: "u1", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: deck(A, B, C), visibility: "org" }).returning();

  const io: TurnIo = {
    stream: async function* () {
      yield '<data>{"values":[],"charts":[]}</data><slide replace="2">\n## 报价方案（更新）\n\n- 型号 B\n</slide><reply-lang>zh-CN</reply-lang><reply>已更新第 2 页</reply>';
      yield { stop: "complete", usage: { input_tokens: 100, output_tokens: 30 } } as StreamEnd;
    },
    save: saveTurn,
    reply: async () => {},
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: row, org, userId: "u1", message: "把这页的型号改成 B", slideIndex: 1, turnId: "m-r1",
    uiLang: "zh", slides: [A, B, C], page: true, stored: [], data: { values: {}, charts: {} },
    sources: [], mayAsk: true, signal: new AbortController().signal,
  }, io);
  assert.equal(outcome.status, "saved");
  if (outcome.status === "saved") {
    const after = reportSlides(outcome.markdown);
    assert.equal(after.length, 3);
    assert.equal(after[0], A, "untouched slide 1 is byte-for-byte identical");
    assert.equal(after[1], "## 报价方案（更新）\n\n- 型号 B");
    assert.equal(after[2], C, "untouched slide 3 is byte-for-byte identical");
  }
});

at("when AI adds a slide while viewing another page, the studio saves the new slide and jumps to it", async () => {
  const s = await sits("zh");
  await s.tab.pick("封面"); // viewing slide 1
  const INSTALL = "## 安装四步\n\n1. 开箱\n2. 定位\n3. 接线\n4. 验收";
  const withInstall = deck(A, B, INSTALL, C);
  const [org] = await db.select().from(orgs);
  s.tab.answers.push(async () => {
    const [row] = await db.select().from(decks).where(eq(decks.id, "d1"));
    const saved = await saveTurn({
      deck: row, org, userId: "u1", instruction: "在付款方式前面加一页，讲安装的四步", slideIndex: null,
      slides: [A, B, INSTALL, C], values: [], charts: [], reply: "已在付款方式前面加入安装四步。", lang: null, noticeLang: "zh", rejected: [], userText: "",
    });
    return { events: [{ event: "turn", data: { messageId: "m-add" } }, { event: "reply", data: { text: "已在付款方式前面加入安装四步。" } }, { event: "done", data: { ...saved, mark: markOf(saved.markdown) } }] };
  });
  await s.tab.type("在付款方式前面加一页，讲安装的四步");
  await s.tab.send();
  for (const end = Date.now() + 3000; s.tab.preview().source !== withInstall && Date.now() < end;) await s.tab.does(() => new Promise((r) => setTimeout(r, 25)));
  assert.equal(await s.saved(), withInstall);
  assert.equal(s.tab.preview().current, 2, "canvas jumps to the newly inserted slide at index 2");
});

// --- Task 3 (Item 89 #2): Colleague adds a slide before the current slide while Advanced box is open ---

at("when a colleague inserts a slide before the current slide, the Advanced box stays on the same slide", async () => {
  const s = await sits("zh", { search: "?tab=text" });
  await s.tab.pick("报价方案"); // viewing slide 2 (B) in Advanced
  assert.equal(s.tab.slideBox().props.value, B);

  const X = "# 新增前置页\n\n同事加的";
  await s.colleague(deck(X, A, B, C));

  assert.equal(s.tab.slideBox().props.value, B, "Advanced box must stay on slide B instead of jumping to slide A");
  assert.equal(s.tab.preview().current, 2, "selection follows slide B to its new index 2");
});

at("when a colleague inserts a slide before slide 1 while Advanced is open with no explicit selection, Advanced stays on slide 1", async () => {
  const s = await sits("zh", { search: "?tab=text" });
  assert.equal(s.tab.slideBox().props.value, A);

  const X = "# 新增前置页\n\n同事加的";
  await s.colleague(deck(X, A, B, C));

  assert.equal(s.tab.slideBox().props.value, A, "Advanced box must stay on slide A instead of jumping to X");
  assert.equal(s.tab.preview().current, 1, "selection follows slide A to its new index 1");
});

// --- R2 Fixes: Source 1 (unnumbered <slide>, single-quoted replace, replace="0"/invalid attr) ---

test("unnumbered single <slide> on a multi-slide deck never wipes the other slides or claims success", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => `## 第 ${i + 1} 页\n\n内容 ${i + 1}`);
  const [org] = await db.select().from(orgs);
  await db.delete(decks);
  const [row] = await db.insert(decks).values({
    id: "d-plain-10", orgId: "org", ownerId: "u1", kind: "slides", title: "十页", lang: "zh-CN", theme: "vault", markdown: deck(...ten), visibility: "org",
  }).returning();

  const replies: string[] = [];
  const io: TurnIo = {
    stream: async function* () {
      yield "<slide>\n## 改好的第二页\n</slide><reply-lang>zh-CN</reply-lang><reply>改好了</reply>";
      yield { stop: "complete", usage: { input_tokens: 50, output_tokens: 20 } } as StreamEnd;
    },
    save: saveTurn,
    reply: async (r) => { replies.push(r.reply); },
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: row, org, userId: "u1", message: "这页改一下", slideIndex: 1, turnId: "m-plain",
    uiLang: "zh", slides: ten, page: true, stored: [], data: { values: {}, charts: {} },
    sources: [], mayAsk: true, signal: new AbortController().signal,
  }, io);

  assert.equal(outcome.status, "failed", "ambiguous unnumbered single <slide> must fail rather than wipe 9 slides");
  assert.equal(replies.length, 0, "must not save a misleading success reply");
  const [after] = await db.select().from(decks).where(eq(decks.id, "d-plain-10"));
  assert.deepEqual(reportSlides(after.markdown), ten, "all 10 slides remain completely untouched");
});

test("unnumbered single <slide> triggers retry and succeeds when retry uses <slide replace=\"N\">", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => `## 第 ${i + 1} 页\n\n内容 ${i + 1}`);
  const [org] = await db.select().from(orgs);
  await db.delete(decks);
  const [row] = await db.insert(decks).values({
    id: "d-plain-retry", orgId: "org", ownerId: "u1", kind: "slides", title: "十页", lang: "zh-CN", theme: "vault", markdown: deck(...ten), visibility: "org",
  }).returning();

  let calls = 0;
  const io: TurnIo = {
    stream: async function* () {
      calls++;
      if (calls === 1) yield "<slide>\n## 改好的第二页\n</slide><reply-lang>zh-CN</reply-lang><reply>改好了</reply>";
      else yield '<slide replace="2">\n## 改好的第二页\n</slide><reply-lang>zh-CN</reply-lang><reply>已更新第 2 页</reply>';
      yield { stop: "complete", usage: { input_tokens: 50, output_tokens: 20 } } as StreamEnd;
    },
    save: saveTurn,
    reply: async () => {},
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: row, org, userId: "u1", message: "这页改一下", slideIndex: 1, turnId: "m-plain-retry",
    uiLang: "zh", slides: ten, page: true, stored: [], data: { values: {}, charts: {} },
    sources: [], mayAsk: true, signal: new AbortController().signal,
  }, io);

  assert.equal(calls, 2);
  assert.equal(outcome.status, "saved");
  const [after] = await db.select().from(decks).where(eq(decks.id, "d-plain-retry"));
  assert.deepEqual(reportSlides(after.markdown), ten.with(1, "## 改好的第二页"));
});

test("single-quoted replace='2' edits slide 2, while replace=\"0\" and invalid <slide> attributes fail without claiming success", async () => {
  const parser = new ReportStreamParser();
  const singleQuoteEvents = [
    ...parser.push("<slide replace='2'>\n## 单引号更新\n</slide><reply-lang>zh-CN</reply-lang><reply>改好了</reply>"),
    ...parser.end(),
  ];
  const sqSlide = singleQuoteEvents.find((e) => e.type === "slide");
  assert.ok(sqSlide && sqSlide.type === "slide" && sqSlide.replace === 1, "single-quoted replace='2' maps to 0-based index 1");

  const [org] = await db.select().from(orgs);
  await db.delete(decks);
  const [row] = await db.insert(decks).values({
    id: "d-bad-attr", orgId: "org", ownerId: "u1", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown: deck(A, B, C), visibility: "org",
  }).returning();

  for (const [label, chunk] of [
    ['replace="0"', '<slide replace="0">\n## 第零页\n</slide><reply-lang>zh-CN</reply-lang><reply>改好了</reply>'],
    ["invalid attr", '<slide page="2">\n## 未知属性\n</slide><reply-lang>zh-CN</reply-lang><reply>改好了</reply>'],
  ] as const) {
    const replies: string[] = [];
    const io: TurnIo = {
      stream: async function* () {
        yield chunk;
        yield { stop: "complete", usage: { input_tokens: 10, output_tokens: 10 } } as StreamEnd;
      },
      save: saveTurn,
      reply: async (r) => { replies.push(r.reply); },
      log: async () => {},
      whyNotStart: async () => null,
      charge: async () => null,
      cards: async () => [],
    };
    const outcome = await runTurn({
      deck: row, org, userId: "u1", message: "改一页", slideIndex: 1, turnId: `m-${label}`,
      uiLang: "zh", slides: [A, B, C], page: true, stored: [], data: { values: {}, charts: {} },
      sources: [], mayAsk: true, signal: new AbortController().signal,
    }, io);
    assert.equal(outcome.status, "failed", `${label} must fail rather than falsely report success`);
    assert.equal(replies.length, 0, `${label} must not save a reply`);
    const [after] = await db.select().from(decks).where(eq(decks.id, "d-bad-attr"));
    assert.deepEqual(reportSlides(after.markdown), [A, B, C], `${label} leaves deck untouched`);
  }
});

// --- R2 Fixes: Source 2a (mergeDrafts reorder conflicts A/B/C) ---

test("mergeDrafts never drops or duplicates slides when one or both sides reorder (scenarios A, B, C)", () => {
  const [S1, S2, S3, S4, S5] = ["# 封面", "## 背景", "## 方案", "## 规格对比", "## 单价"];
  const base = deck(S1, S2, S3, S4, S5);

  // Scenario A: I move S5 up, colleague edits S5 -> both preserved, 5 distinct slides
  const mineA = deck(S1, S2, S3, S5, S4);
  const theirsA = deck(S1, S2, S3, S4, "## 单价\n\n99 元");
  const resA = mergeDrafts(base, mineA, theirsA);
  assert.ok("merged" in resA, "pure reorder + text edit auto-merges without conflict");
  if ("merged" in resA) {
    assert.deepEqual(reportSlides(resA.merged), [S1, S2, S3, "## 单价\n\n99 元", S4]);
  }
  // Scenario A variant: I move S5 up AND edit S5, colleague edits S5 -> whole-deck conflict, neither choice loses or duplicates a slide
  const mineA2 = deck(S1, S2, S3, "## 单价\n\n88 元", S4);
  assert.deepEqual(mergeDrafts(base, mineA2, theirsA), { conflict: { slides: null } });
  const pickTheirsA = mergeDrafts(base, mineA2, theirsA, "theirs");
  assert.ok("merged" in pickTheirsA);
  if ("merged" in pickTheirsA) assert.deepEqual(reportSlides(pickTheirsA.merged), [S1, S2, S3, S4, "## 单价\n\n99 元"]);

  // Scenario B: both sides reorder differently -> whole-deck conflict, picking mine keeps all slides without dropping or duplicating
  const mineB = deck(S2, S1, S3, S4, S5);
  const theirsB = deck(S1, S3, S2, S4, S5);
  assert.deepEqual(mergeDrafts(base, mineB, theirsB), { conflict: { slides: null } });
  const pickMineB = mergeDrafts(base, mineB, theirsB, "mine");
  assert.ok("merged" in pickMineB);
  if ("merged" in pickMineB) assert.deepEqual(reportSlides(pickMineB.merged), [S2, S1, S3, S4, S5]);

  // Scenario C: I edit S5, colleague swaps S4 and S5 -> both preserved, 5 distinct slides
  const mineC = deck(S1, S2, S3, S4, "## 单价\n\n含税");
  const theirsC = deck(S1, S2, S3, S5, S4);
  const resC = mergeDrafts(base, mineC, theirsC);
  assert.ok("merged" in resC, "text edit + colleague pure reorder auto-merges");
  if ("merged" in resC) {
    assert.deepEqual(reportSlides(resC.merged), [S1, S2, S3, "## 单价\n\n含税", S4]);
  }
});

// --- R2 Fixes: Source 2b (unsaved words in Advanced + colleague inserts slide in front) ---

at("unsaved words in Advanced stay on the same slide when a colleague inserts a slide in front and triggers conflict", async () => {
  const five = [A, B, C, "## 四", "## 五"];
  const s = await sits("zh", { markdown: deck(...five), search: "?tab=text" });
  await s.tab.pick("付款方式");
  const box = () => s.tab.slideBox().props.value as string;
  assert.equal(box(), C);
  const typeInBox = (value: string) => s.tab.does(() => (s.tab.slideBox().props.onChange as (e: object) => void)({
    target: Object.assign(s.tab.slideBox(), { value, selectionStart: value.length, selectionEnd: value.length }),
    nativeEvent: { inputType: "insertText", data: "x", isComposing: false },
  }));
  await typeInBox(C + "甲");
  await s.colleague(deck("# 同事加的", ...five));
  await s.tab.does(() => new Promise((r) => setTimeout(r, 1500)));
  assert.equal(box(), C + "甲", "Advanced box must stay on slide C with unsaved words instead of jumping to slide 4");
  assert.equal(s.tab.preview().current, 2, "selection stays at index 2 until conflict is resolved");
});

// --- R2 Fixes: Source 2c (addedSlideIndex & AI done jump + follow on delete/reorder) ---

test("addedSlideIndex returns the newly added slide even when an earlier slide was also edited", () => {
  const before = ["# 封面", "## 目录\n- 方案\n- 报价", "## 方案", "## 报价"];
  const afterEditAndAppend = ["# 封面", "## 目录\n- 方案\n- 报价\n- 售后", "## 方案", "## 报价", "## 售后服务\n- 7x24 支持"];
  assert.equal(addedSlideIndex(before, afterEditAndAppend), 4, "jumps to appended slide 5, not edited slide 2");

  const afterEditAndInsertAdjacent = ["# 封面", "## 目录\n- 方案\n- 报价\n- 售后", "## 售后服务\n- 7x24 支持", "## 方案", "## 报价"];
  assert.equal(addedSlideIndex(before, afterEditAndInsertAdjacent), 2, "distinguishes newly inserted slide from adjacent edited slide");
});

at("when AI edits the current slide while a colleague inserts a slide at the front, studio follows the edited slide instead of jumping to the colleague's slide", async () => {
  const s = await sits("zh");
  await s.tab.pick("报价方案"); // viewing slide 2 (index 1, B)
  const X = "# 同事加的封面";
  const B2 = "## 报价方案（AI 改后）\n\n- 型号 B";
  const [org] = await db.select().from(orgs);
  s.tab.answers.push(async () => {
    // Colleague inserted X at index 0 while AI was editing slide 2 (B)
    const [row] = await db.select().from(decks).where(eq(decks.id, "d1"));
    await db.update(decks).set({ markdown: deck(X, A, B, C) }).where(eq(decks.id, "d1"));
    const saved = await saveTurn({
      deck: row, org, userId: "u1", instruction: "把这页改一下", slideIndex: 1,
      slides: [], replacements: [{ index: 1, markdown: B2 }],
      values: [], charts: [], reply: "已修改第 2 页。", lang: null, noticeLang: "zh", rejected: [], userText: "",
    });
    return {
      events: [
        { event: "turn", data: { messageId: "m-4b" } },
        { event: "slide", data: { index: 1, replace: 1, markdown: B2 } },
        { event: "reply", data: { text: "已修改第 2 页。" } },
        { event: "done", data: { ...saved, mark: markOf(saved.markdown) } },
      ],
    };
  });
  await s.tab.type("把这页改一下");
  await s.tab.send();
  for (const end = Date.now() + 3000; s.tab.preview().source !== deck(X, A, B2, C) && Date.now() < end;) await s.tab.does(() => new Promise((r) => setTimeout(r, 25)));
  assert.equal(await s.saved(), deck(X, A, B2, C));
  assert.equal(s.tab.preview().current, 2, "canvas follows edited slide B2 to index 2 instead of jumping to colleague slide X at index 0");
});

at("when a colleague reorders slides or AI deletes an earlier slide, selection follows the same slide", async () => {
  const s = await sits("zh");
  await s.tab.pick("付款方式"); // viewing C at index 2
  // Colleague reorders: [A, B, C] -> [C, A, B]
  await s.colleague(deck(C, A, B));
  assert.equal(s.tab.preview().current, 0, "selection follows C to index 0 after colleague reorder");

  // Move to B (now at index 2), then AI deletes C (index 0) -> [A, B]
  await s.tab.pick("报价方案"); // B at index 2
  const [org] = await db.select().from(orgs);
  s.tab.answers.push(async () => {
    const [row] = await db.select().from(decks).where(eq(decks.id, "d1"));
    const saved = await saveTurn({
      deck: row, org, userId: "u1", instruction: "删掉付款方式", slideIndex: null,
      slides: [A, B], values: [], charts: [], reply: "已删除。", lang: null, noticeLang: "zh", rejected: [], userText: "",
    });
    return {
      events: [
        { event: "turn", data: { messageId: "m-del" } },
        { event: "slide", data: { index: 0, markdown: A } },
        { event: "slide", data: { index: 1, markdown: B } },
        { event: "reply", data: { text: "已删除。" } },
        { event: "done", data: { ...saved, mark: markOf(saved.markdown) } },
      ],
    };
  });
  await s.tab.type("删掉付款方式");
  await s.tab.send();
  for (const end = Date.now() + 3000; s.tab.preview().source !== deck(A, B) && Date.now() < end;) await s.tab.does(() => new Promise((r) => setTimeout(r, 25)));
  assert.equal(s.tab.preview().current, 1, "selection follows B to index 1 after AI deletes earlier slide");
});

// --- R3 Fixes: Issue 1 (auto-save after colleague reorder must follow the edited slide) ---

at("R3-1: typing in Advanced across auto-save after colleague reorders keeps second half on the same slide", async () => {
  const [S1, S2, S3, S4, S5] = ["# 封面", "## 背景", "## 方案", "## 单价\n\n100 元", "## 规格对比\n\n型号 A"];
  const s = await sits("zh", { markdown: deck(S1, S2, S3, S4, S5), search: "?tab=text" });
  await s.tab.pick("规格对比");
  const box = () => s.tab.slideBox().props.value as string;
  assert.equal(box(), S5);
  const typeInBox = (value: string) => s.tab.does(() => (s.tab.slideBox().props.onChange as (e: object) => void)({
    target: Object.assign(s.tab.slideBox(), { value, selectionStart: value.length, selectionEnd: value.length }),
    nativeEvent: { inputType: "insertText", data: "x", isComposing: false },
  }));

  // Type first half in slide 5 ("规格对比"), then colleague moves slide 5 to the front in DB (no refresh yet)
  await typeInBox(S5 + "前半句");
  await db.update(decks).set({ markdown: deck(S5, S1, S2, S3, S4), updatedAt: new Date() }).where(eq(decks.id, "d1"));
  // Wait for auto-save to merge the colleague's reorder and save
  await s.stored(deck(S5 + "前半句", S1, S2, S3, S4));

  // Selection and Advanced box must follow "规格对比" to index 0, NOT stay on index 4 ("单价")
  assert.equal(s.tab.preview().current, 0, "selection must follow moved slide to index 0 on auto-save merge");
  assert.equal(box(), S5 + "前半句", "Advanced box must still show 规格对比 with first half");

  // Type second half and wait for auto-save: both halves must land in "规格对比", leaving "单价" untouched
  await typeInBox(box() + "后半句");
  await s.stored(deck(S5 + "前半句后半句", S1, S2, S3, S4));
});

// --- R3 Fixes: Issue 2 (multiple unnumbered <slide> without <lang> must not wipe remaining slides) ---

test("R3-2: multiple unnumbered <slide> without <lang> on a 10-slide deck are rejected and retried instead of wiping 8 slides", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => `## 第 ${i + 1} 页\n\n内容 ${i + 1}`);
  const [org] = await db.select().from(orgs);
  await db.delete(decks);
  const [row] = await db.insert(decks).values({
    id: "d-plain-two", orgId: "org", ownerId: "u1", kind: "slides", title: "十页", lang: "zh-CN", theme: "vault", markdown: deck(...ten), visibility: "org",
  }).returning();

  // Case A: AI keeps returning 2 unnumbered <slide> without <lang> -> fails, all 10 slides untouched
  const replies: string[] = [];
  const ioFail: TurnIo = {
    stream: async function* () {
      yield "<slide>\n## 第 2 页精简\n</slide><slide>\n## 第 7 页精简\n</slide><reply-lang>zh-CN</reply-lang><reply>改好了</reply>";
      yield { stop: "complete", usage: { input_tokens: 50, output_tokens: 30 } } as StreamEnd;
    },
    save: saveTurn,
    reply: async (r) => { replies.push(r.reply); },
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const failed = await runTurn({
    deck: row, org, userId: "u1", message: "第 2 页和第 7 页都改短", slideIndex: 1, turnId: "m-two-fail",
    uiLang: "zh", slides: ten, page: true, stored: [], data: { values: {}, charts: {} },
    sources: [], mayAsk: true, signal: new AbortController().signal,
  }, ioFail);
  assert.equal(failed.status, "failed", "2 unnumbered <slide> without <lang> must fail rather than wipe 8 slides");
  assert.equal(replies.length, 0, "must not save a misleading success reply");
  const [afterFail] = await db.select().from(decks).where(eq(decks.id, "d-plain-two"));
  assert.deepEqual(reportSlides(afterFail.markdown), ten, "all 10 slides remain completely untouched");

  // Case B: AI retries with <slide replace="2"> and <slide replace="7"> -> succeeds, other 8 slides untouched
  let calls = 0;
  const ioRetry: TurnIo = {
    stream: async function* () {
      calls++;
      if (calls === 1) yield "<slide>\n## 第 2 页精简\n</slide><slide>\n## 第 7 页精简\n</slide><reply-lang>zh-CN</reply-lang><reply>改好了</reply>";
      else yield '<slide replace="2">\n## 第 2 页精简\n</slide><slide replace="7">\n## 第 7 页精简\n</slide><reply-lang>zh-CN</reply-lang><reply>已精简第 2、7 页</reply>';
      yield { stop: "complete", usage: { input_tokens: 50, output_tokens: 30 } } as StreamEnd;
    },
    save: saveTurn,
    reply: async () => {},
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const retried = await runTurn({
    deck: row, org, userId: "u1", message: "第 2 页和第 7 页都改短", slideIndex: 1, turnId: "m-two-retry",
    uiLang: "zh", slides: ten, page: true, stored: [], data: { values: {}, charts: {} },
    sources: [], mayAsk: true, signal: new AbortController().signal,
  }, ioRetry);
  assert.equal(calls, 2);
  assert.equal(retried.status, "saved");
  const [afterRetry] = await db.select().from(decks).where(eq(decks.id, "d-plain-two"));
  assert.deepEqual(reportSlides(afterRetry.markdown), ten.with(1, "## 第 2 页精简").with(6, "## 第 7 页精简"));
});

// --- R3 Fixes: Issue 3 (whole-deck compression to 1 slide with <lang> must succeed on 3+ slide decks) ---

test("R3-3: compressing a 3+ slide deck to 1 slide with <lang> succeeds on the first try", async () => {
  const five = Array.from({ length: 5 }, (_, i) => `## 第 ${i + 1} 页\n\n内容 ${i + 1}`);
  const [org] = await db.select().from(orgs);
  await db.delete(decks);
  const [row] = await db.insert(decks).values({
    id: "d-compress-1", orgId: "org", ownerId: "u1", kind: "slides", title: "五页", lang: "zh-CN", theme: "vault", markdown: deck(...five), visibility: "org",
  }).returning();

  let calls = 0;
  const io: TurnIo = {
    stream: async function* () {
      calls++;
      yield '<lang>zh-CN</lang><data>{"values":[],"charts":[]}</data><slide>\n# 封面\n\n只留这一页\n</slide><reply-lang>zh-CN</reply-lang><reply>已压缩为 1 页。</reply>';
      yield { stop: "complete", usage: { input_tokens: 50, output_tokens: 30 } } as StreamEnd;
    },
    save: saveTurn,
    reply: async () => {},
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: row, org, userId: "u1", message: "整份压成一页，只留封面", slideIndex: null, turnId: "m-compress-1",
    uiLang: "zh", slides: five, page: true, stored: [], data: { values: {}, charts: {} },
    sources: [], mayAsk: true, signal: new AbortController().signal,
  }, io);

  assert.equal(calls, 1, "whole-deck output with <lang> must succeed on first try without rejection");
  assert.equal(outcome.status, "saved");
  const [after] = await db.select().from(decks).where(eq(decks.id, "d-compress-1"));
  assert.deepEqual(reportSlides(after.markdown), ["# 封面\n\n只留这一页"]);
});
