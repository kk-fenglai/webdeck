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
import { runTurn, type TurnIo } from "./slides/run-turn";
import { saveTurn } from "./slides/store";
import { ReportStreamParser } from "./slides/stream";
import { reportSlides } from "./slides/turn";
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
  await s.tab.does(() => new Promise((r) => setTimeout(r, 200)));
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
