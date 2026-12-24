import test from "node:test";
import assert from "node:assert/strict";
import { msg } from "./i18n/errors";
import { coverTitle, dropFirstTurn, nextTitle, pageLang, provisionalTitle, readFirstTurn, saveFirstTurn } from "./first-turn";

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("a first turn stays until it is dropped, and only for the account that wrote it", () => {
  const s = memoryStorage();
  saveFirstTurn(s, "u1", "d1", { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }] });
  assert.deepEqual(readFirstTurn(s, "u1", "d1"), { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }], failed: [] });
  assert.equal(readFirstTurn(s, "u1", "d1")?.message, "做 Q3 汇报", "reading it again after a reload");
  assert.equal(readFirstTurn(s, "u2", "d1"), null);
  dropFirstTurn(s, "u1", "d1");
  assert.equal(readFirstTurn(s, "u1", "d1"), null);
});
test("files that could not be read travel with their reason", () => {
  const reason = msg("read.failed", { reason: msg("file.unsupported", { ext: "dwg" }) });
  const s = memoryStorage();
  // the first is stored with the project all the same, and is removed by its id
  const failed = [{ id: "f1", name: "图纸.dwg", reason }, { name: "没传上去.pdf", reason }];
  saveFirstTurn(s, "u1", "d1", { message: "做 Q3 汇报", attachments: [], failed });
  assert.deepEqual(readFirstTurn(s, "u1", "d1")?.failed, failed);
});
test("bad JSON is dropped", () => { const s = memoryStorage({ "webdeck:first:u1:d1": "{" }); assert.equal(readFirstTurn(s, "u1", "d1"), null); });
test("empty message is dropped", () => { const s = memoryStorage(); saveFirstTurn(s, "u1", "d1", { message: "  ", attachments: [] }); assert.equal(readFirstTurn(s, "u1", "d1"), null); });

const sentence = "做一份新品发布会的活动方案，下个月在上海办，预算有限，需要列出流程和分工，还要有备选场地";
const named = (after: string, o: { current?: string; before?: string; messages?: string[] } = {}) =>
  nextTitle(o.current ?? provisionalTitle(sentence), o.before ?? "", after, o.messages ?? [sentence]);

test("a page named after its first sentence takes the cover title of its first draft", () => {
  assert.equal(provisionalTitle(sentence).length, 40);
  assert.equal(named("<!-- .class: cover -->\n# 新品发布会**活动方案**\n\n上海 · 12 月"), "新品发布会活动方案");
  assert.equal(named("# 活动方案", { current: "我自己起的名字" }), null, "a name the author chose is kept");
  assert.equal(named("- no heading"), null);
});
test("a page started from several lines gets a one-line name, and still takes the cover title", () => {
  const lines = "给德国客户做方案\n\n产品 Alpine 500\nMOQ 1000";
  assert.equal(provisionalTitle(lines), "给德国客户做方案 产品 Alpine 500 MOQ 1000");
  assert.equal(named("# Alpine 500", { current: provisionalTitle(lines), messages: [lines] }), "Alpine 500");
});
test("the name can still come from a later turn, when the first ones made no cover", () => {
  assert.equal(named("# 书柜报价", { current: "？？？", messages: ["？？？", "给法国客户做报价"] }), "书柜报价");
});
test("a new page starts in the interface language of its sentence", () => {
  assert.equal(pageLang("Launch plan for the new chair"), "en");
  assert.equal(pageLang("新品发布会 plan"), "zh-CN");
});
test("a cover that is still a placeholder, or needs a number to read, does not become the page's name", () => {
  assert.equal(named("# [[To confirm: company name]]\n\ntagline"), null);
  assert.equal(named("## 报价 {{v:total}} 值"), null);
});
test("a name that came from the cover follows it; one the author chose does not", () => {
  const before = "## 餐桌报价\n\n- 一";
  const after = "<!-- .class: cover -->\n# Müller 实木餐桌报价方案\n\n---\n\n## 餐桌报价\n\n- 一";
  assert.equal(named(after, { current: "餐桌报价", before, messages: [] }), "Müller 实木餐桌报价方案");
  assert.equal(named(after, { current: "给 Müller 的报价", before, messages: [] }), null);
  assert.equal(named(before, { current: "餐桌报价", before, messages: [] }), null);
  assert.equal(coverTitle("# 价格 5\\*3 [官网](https://a.b)"), "价格 5*3 官网");
});
