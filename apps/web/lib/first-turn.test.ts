import test from "node:test";
import assert from "node:assert/strict";
import { saveFirstTurn, takeFirstTurn , pageLang, provisionalTitle, titleFromFirstDraft } from "./first-turn";

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("round trip and single use", () => {
  const s = memoryStorage();
  saveFirstTurn(s, "d1", { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }] });
  assert.deepEqual(takeFirstTurn(s, "d1"), { message: "做 Q3 汇报", attachments: [{ id: "f1", name: "a.xlsx" }], failed: [] });
  assert.equal(takeFirstTurn(s, "d1"), null);
});
test("files that could not be read travel with their reason", () => {
  const s = memoryStorage();
  saveFirstTurn(s, "d1", { message: "做 Q3 汇报", attachments: [], failed: [{ name: "图纸.dwg", reason: "读取失败：不支持 .dwg 格式的文件" }] });
  assert.deepEqual(takeFirstTurn(s, "d1")?.failed, [{ name: "图纸.dwg", reason: "读取失败：不支持 .dwg 格式的文件" }]);
});
test("bad JSON is dropped", () => { const s = memoryStorage({ "webdeck:first:d1": "{" }); assert.equal(takeFirstTurn(s, "d1"), null); assert.equal(s.getItem("webdeck:first:d1"), null); });
test("empty message is dropped", () => { const s = memoryStorage(); saveFirstTurn(s, "d1", { message: "  ", attachments: [] }); assert.equal(takeFirstTurn(s, "d1"), null); });

test("a page named after its first sentence takes the cover title of its first draft", () => {
  const sentence = "做一份新品发布会的活动方案，下个月在上海办，预算有限，需要列出流程和分工，还要有备选场地";
  const draft = "<!-- .class: cover -->\n# 新品发布会**活动方案**\n\n上海 · 12 月";
  assert.equal(provisionalTitle(sentence).length, 40);
  assert.equal(titleFromFirstDraft(provisionalTitle(sentence), sentence, draft), "新品发布会活动方案");
  assert.equal(titleFromFirstDraft("我自己起的名字", sentence, draft), null, "a name the author chose is kept");
  assert.equal(titleFromFirstDraft(provisionalTitle(sentence), sentence, "- no heading"), null);
});
test("a new page starts in the interface language of its sentence", () => {
  assert.equal(pageLang("Launch plan for the new chair"), "en");
  assert.equal(pageLang("新品发布会 plan"), "zh-CN");
});
test("a cover that is still a placeholder does not become the page's name", () => {
  const sentence = "A one-page introduction of our company";
  assert.equal(titleFromFirstDraft(provisionalTitle(sentence), sentence, "# [[To confirm: company name]]\n\ntagline"), null);
});
