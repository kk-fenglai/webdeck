// Slides nobody has written yet can be written without the AI: the box is found from the empty preview, takes typed and
// pasted text, and what stands in it is saved, undone and kept apart from somebody else's as in slides that have text.
// The real studio in the tab of ./test-studio, the real actions and database. Browsers are walked through by hand.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { ACCESS, openTab } from "./test-studio";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildDeck, decodeEntities } from "../../../packages/deck/src/markdown";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { decks, deckVersions, members, orgs, users } from "./db/schema";
import { markOf } from "./slides/draft";
import type { Lang } from "./i18n/core";
import type { StudioMessage } from "@/components/slides-studio";

const WORDS = {
  zh: {
    wide: "还没有内容。在右边说一句话，或拖入文件，也可以自己写。", phone: "还没有内容。点右上角的「工具」，说一句话或添加文件，也可以自己写。",
    failed: "也可以自己写。", write: "自己写", hint: "在这里写，或粘贴写好的文字。", advanced: "高级", none: "还没有页面", tools: "工具",
    plainWide: "还没有内容。在右边说一句话，或拖入文件。", plainPhone: "还没有内容。点右上角的「工具」，说一句话或添加文件。", marks: "--- 分页 · # 标题 · ", more: "--- 分页", undo: "撤销", redo: "重做", retry: "重试",
  },
  en: {
    wide: "Nothing here yet. Say something on the right, drop files, or write it yourself.", phone: "Nothing here yet. Tap Tools at the top right to say something or add files, or write it yourself.",
    failed: "Or write it yourself.", write: "write it yourself", hint: "Write here, or paste text you already have.", advanced: "Advanced", none: "No slides yet", tools: "Tools",
    plainWide: "Nothing here yet. Say something on the right, or drop files.", plainPhone: "Nothing here yet. Tap Tools at the top right to say something or add files.", marks: "--- new slide · # heading · ", more: "--- new slide", undo: "Undo", redo: "Redo", retry: "retry",
  },
};
const PLAIN = "价格*不含税，运费*另计\n1. 10*20 cm\n# 3 号仓库";

before(async () => {
  await migrated();
  await db.insert(users).values(["u1", "u2"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(members).values(["u1", "u2"].map((userId) => ({ orgId: "org", userId, role: "admin" as const })));
});

let close = async () => {};
/** Somebody at slides that say `markdown`; nothing yet, unless a test says otherwise. */
async function sits(lang: Lang = "zh", { markdown = "", messages = [] as StudioMessage[], search = "" } = {}) {
  await close();
  await db.delete(decks);
  await db.insert(decks).values({ id: "d1", orgId: "org", ownerId: "u1", kind: "slides", title: "报价", lang: "zh-CN", theme: "vault", markdown, visibility: "org" });
  const tab = await openTab("slides", { markdown, messages }, { lang, search });
  close = tab.leave;
  const saved = async () => (await db.select().from(decks).where(eq(decks.id, "d1")))[0].markdown;
  const value = () => tab.slideBox().props.value as string;
  type Box = ReturnType<typeof tab.slideBox> & { value: string; selectionStart: number; selectionEnd: number };
  /** The box as the browser has it, with the caret at `caret`. */
  const at = (caret = value().length) => { const box = Object.assign(tab.slideBox(), { value: value(), selectionStart: caret, selectionEnd: caret }) as Box; tab.focus(box); return box; };
  const event = (box: Box, more: object = {}) => ({ target: box, currentTarget: box, preventDefault() {}, ...more });
  const call = (name: string, box: Box, more: object = {}) => (box.props[name] as (e: object) => void)(event(box, more));
  return {
    tab, saved, value, at,
    write: () => tab.press(WORDS[lang].write),
    types: async (letters: string) => { for (const data of letters) await tab.does(() => { const box = at(); Object.assign(box, { value: box.value + data, selectionStart: box.value.length + data.length }); call("onChange", box, { nativeEvent: { inputType: "insertText", data, isComposing: false } }); }); },
    /** Returns whether the studio put the text in; if not, the browser does. */
    paste: async (text: string, caret?: number, to = caret) => {
      let taken = false;
      await tab.does(() => {
        const box = at(caret), start = box.selectionStart, end = to ?? start;
        box.selectionEnd = end;
        call("onPaste", box, { clipboardData: { getData: () => text }, preventDefault() { taken = true; } });
        if (taken) return;
        const next = box.value.slice(0, start) + text.replace(/\r\n?/g, "\n") + box.value.slice(end);
        call("onChange", Object.assign(box, { value: next, selectionStart: start + text.length }), { nativeEvent: { inputType: "insertFromPaste", data: null, isComposing: false } });
      });
      return taken;
    },
    /** Copies or cuts the first letters of the box, `length` of them; returns them. */
    takes: async (how: "Copy" | "Cut", length: number) => {
      const box = Object.assign(at(0), { selectionEnd: length }), text = box.value.slice(0, length);
      await tab.does(() => (box.props[`on${how}`] as ((e: object) => void) | undefined)?.(event(box)));
      if (how === "Cut") await tab.does(() => call("onChange", Object.assign(box, { value: box.value.slice(length), selectionStart: 0, selectionEnd: 0 }), { nativeEvent: { inputType: "deleteByCut", data: null, isComposing: false } }));
      return text;
    },
    composes: (text: string) => tab.does(() => { const box = at(); call("onCompositionStart", box); call("onChange", Object.assign(box, { value: box.value + text }), { nativeEvent: { inputType: "insertCompositionText", isComposing: true } }); }),
    composed: (text: string) => tab.does(() => call("onCompositionEnd", Object.assign(at(), { value: text, selectionStart: text.length }))),
    key: (key: string, shiftKey = false) => tab.does(() => call("onKeyDown", at(), { key, ctrlKey: true, metaKey: false, altKey: false, shiftKey, nativeEvent: { isComposing: false } })),
    stored: (want: string) => tab.does(async () => { let is = ""; for (const end = Date.now() + 5000; (is = await saved()) !== want;) { assert.ok(Date.now() < end, `it is not saved: ${JSON.stringify(is)}`); await new Promise((r) => setTimeout(r, 40)); } }),
    /** Somebody else changes the slides on the server; `heard`: the studio reads them again at once, not only with its next save. */
    colleague: async (markdown: string, heard = false) => {
      const updatedAt = new Date();
      await db.update(decks).set({ markdown, updatedAt }).where(eq(decks.id, "d1"));
      if (!heard) return;
      Object.assign(tab.project, { markdown, changedAt: updatedAt.toISOString() });
      await tab.does(() => tab.router.refresh());
    },
  };
}
type Studio = Awaited<ReturnType<typeof sits>>;
const at = (name: string, run: () => Promise<void>) => test(name, async () => { await actAs("u1", run); });
const has = (s: Studio, name: string) => { try { s.tab.attr(name, "type"); return true; } catch { return false; } };
const asked = async (s: Studio) => { for (const end = Date.now() + 5000; !has(s, "用我的") || !has(s, "用最新的");) { assert.ok(Date.now() < end, "nobody is asked"); await s.tab.does(() => new Promise((r) => setTimeout(r, 40))); } };
const boxes = (s: Studio) => { try { s.tab.slideBox(); return true; } catch { return false; } };

for (const lang of ["zh", "en"] as const) at(`${lang}: the empty preview says one can write, and that opens the box with the caret in it`, async () => {
  const w = WORDS[lang], s = await sits(lang);
  for (const words of [w.wide, w.phone]) assert.ok(s.tab.text().includes(words), words);
  assert.ok(w.phone.includes(w.tools) && has(s, w.tools), "the button is called what the words call it");
  await s.write();
  assert.ok(document.activeElement === (s.tab.slideBox() as unknown));
  assert.equal(s.tab.slideBox().props.placeholder, w.hint);
  assert.ok(s.tab.text().includes(w.marks));
  assert.equal(s.tab.attr(w.tools, "aria-expanded"), true, "on a phone the panels are a drawer, and it opens");
  await s.types("你");
  assert.equal(s.tab.slideBox().props.placeholder, undefined);
});

at("what is typed into the empty box is saved letter by letter", async () => {
  const s = await sits();
  await s.write();
  await s.types("你好");
  assert.equal(s.value(), "你好");
  await s.stored("你好\n");
  assert.equal(s.tab.preview().source, "你好\n");
});

at("an input method composes the first words: nothing is saved before it is done, and then once", async () => {
  const s = await sits();
  await s.write();
  await s.composes("ni'hao");
  assert.deepEqual([s.value(), await s.saved()], ["ni'hao", ""]);
  await s.composed("你好");
  assert.equal(s.value(), "你好");
  await s.stored("你好\n");
});

at("plain text keeps its characters, on an empty slide and in one with text; a text that begins with a heading goes as it is", async () => {
  const s = await sits();
  await s.write();
  assert.ok(await s.paste(PLAIN));
  const first = "价格*不含税，运费\\*另计\n\n1\\. 10*20 cm\n\n\\# 3 号仓库";
  assert.equal(s.value(), first);
  // this was left to the browser once, and a reader saw no signs
  assert.ok(await s.paste("*一*"));
  await s.tab.press(WORDS.zh.more);
  assert.ok(await s.paste("*二*"));
  await s.tab.press(WORDS.zh.more);
  await s.paste("# 三\n\n**粗**");
  await s.stored(`${first}*一\\*\n\n---\n\n*二\\*\n\n---\n\n# 三\n\n**粗**\n`);
});

at("pasted text is changed in the box, undone and redone like any other", async () => {
  const s = await sits();
  await s.write();
  await s.paste("1. [[待补充: 名字]]\n<A1> 10*20");
  const pasted = "1\\. &#91;[待补充: 名字]]\n\n<A1> 10*20";
  assert.equal(s.value(), pasted);
  await s.types(" cm");
  await s.stored(`${pasted} cm\n`);
  for (const [again, want] of [[false, pasted], [false, ""], [true, pasted], [true, `${pasted} cm`]] as const) { await s.key("z", again); assert.equal(s.value(), want); }
  await s.stored(`${pasted} cm\n`);
});

/** Written in the box with a number in place of a sign; each time they are read and saved again they could grow. */
const NUMBERED = [["[[待补充: 名字]]", "&#91;[待补充: 名字]]"], ["{{src: 表.xlsx}}", "&#123;{src: 表.xlsx}}"], ["https://example.com/?a=1&amp;b=2", "https://example.com/?a=1&amp;amp;b=2"]];

at("other lines are changed in the box, saved and opened again, time after time: pasted signs neither grow nor change", async () => {
  const s = await sits();
  await s.write();
  await s.paste(["甲", ...NUMBERED.map(([text]) => text), "乙"].join("\n"));
  const kept = NUMBERED.map(([, box]) => box).join("\n\n");
  let first = "甲", last = "乙";
  await s.stored(`${first}\n\n${kept}\n\n${last}\n`);
  for (let round = 1; round <= 4; round++) {
    s.tab.project.markdown = await s.saved();
    await s.tab.reload();
    if (!boxes(s)) await s.tab.press(WORDS.zh.advanced);
    assert.equal(s.value(), `${first}\n\n${kept}\n\n${last}`, `opened again, round ${round}`);
    await s.types("丁");
    last += "丁";
    assert.ok(await s.paste("丙", first.length));
    first += "丙";
    await s.stored(`${first}\n\n${kept}\n\n${last}\n`);
  }
});

for (const how of ["Copy", "Cut"] as const) for (const line of ["\n", "\r\n"]) at(`${how}, ${JSON.stringify(line)}: what was taken from the box goes onto a new slide as it is, and text from elsewhere still keeps its characters`, async () => {
  const s = await sits();
  await s.write();
  await s.paste(`${PLAIN}\nA&amp;B`);
  const first = s.value();
  const text = await s.takes(how, first.length);
  assert.equal(text, first);
  if (how === "Copy") await s.tab.press(WORDS.zh.more);
  assert.equal(await s.paste(text.replaceAll("\n", line)), false);
  const both = how === "Copy" ? `${first}\n\n---\n\n${first}` : first;
  assert.equal(s.value(), both);
  await s.stored(`${both}\n`);
  await s.tab.press(WORDS.zh.more);
  assert.ok(await s.paste("A&amp;B"));
  await s.stored(`${both}\n\n---\n\nA\\&amp;B\n`);
});

at("a title is typed and the text pasted under it, then all of it is replaced: every character is kept, the caret is behind it, and undo takes one paste back", async () => {
  const s = await sits(), text = "价格*不含税，运费*另计\n型号 <b>，交期 30~45 天", is = "价格*不含税，运费\\*另计\n\n型号 \\<b>，交期 30~45 天";
  const caret = () => { const box = document.activeElement as unknown as { value: string; selectionStart: number; selectionEnd: number }; return [box.selectionStart, box.selectionEnd]; };
  /** What a reader of the public page sees. */
  const read = () => {
    const { html } = buildDeck(s.value(), { for: "readers", themeCss: () => "" });
    return html.slice(html.indexOf("<main"), html.indexOf("</main>")).replace(/<[^>]*>|\s/g, "").replace(/&#?\w+;/g, decodeEntities);
  };
  await s.write();
  await s.types("报价清单\n");
  await s.paste(text);
  assert.equal(read(), "报价清单价格*不含税，运费*另计型号<b>，交期30~45天");
  const titled = `报价清单\n\n${is}`;
  assert.equal(s.value(), titled);
  assert.deepEqual(caret(), [titled.length, titled.length]);
  await s.stored(`${titled}\n`);
  await s.paste("新*报价*", 0, titled.length);
  assert.equal(read(), "新*报价*");
  assert.equal(s.value(), "新*报价\\*");
  await s.stored("新*报价\\*\n");
  await s.key("z");
  assert.equal(s.value(), titled);
  await s.key("z");
  assert.equal(s.value(), "报价清单\n");
  await s.key("z", true);
  await s.stored(`${titled}\n`);
  assert.ok(await s.paste("*甲", 2));
  assert.deepEqual([s.value(), caret()], [titled.replace("报价", "报价*甲"), [4, 4]]);
});

at("a paste over parts of two slides leaves one, and into one of the slides' marks it goes as it is", async () => {
  const s = await sits("zh", { markdown: "甲\n\n---\n\n乙 {{src: 表.xlsx}}\n" });
  await s.tab.press(WORDS.zh.advanced);
  await s.types("\n\n---\n\n丙丁");
  assert.ok(await s.paste("*一*", 0, "甲\n\n---\n\n丙".length));
  await s.stored("*一\\*丁\n\n---\n\n乙 {{src: 表.xlsx}}\n");
  const mark = await sits("zh", { markdown: "见 {{src: 表.xlsx}}\n", search: "?tab=text" });
  await mark.paste("*b*", "见 {{src: 表".length);
  await mark.stored("见 {{src: 表*b*.xlsx}}\n");
});

at("a paste while an input method composes, or into a box that cannot be written in, is left to the browser", async () => {
  const s = await sits("zh", { markdown: "# 甲\n", search: "?tab=text" });
  const taken = async (box: object) => { let took = false; await s.tab.does(() => (s.tab.slideBox().props.onPaste as (e: object) => void)({ currentTarget: box, clipboardData: { getData: () => "*一*" }, preventDefault() { took = true; } })); return took; };
  assert.ok(!await taken({ value: "", selectionStart: 0, selectionEnd: 0, readOnly: true }));
  await s.composes("ni");
  assert.ok(!await taken({ value: "# 甲ni", selectionStart: 5, selectionEnd: 5 }));
});

at("a paste between two slides selects the slide it made", async () => {
  const s = await sits("zh", { markdown: "# 甲\n\n---\n\n# 乙\n", search: "?tab=text" });
  await s.types("。\n\n---\n\n\n\n---\n\n# 丙");
  await s.paste("*中*", "# 甲。\n\n---\n\n".length);
  await s.stored("# 甲。\n\n---\n\n*中\\*\n\n---\n\n# 丙\n\n---\n\n# 乙\n");
  assert.equal(s.tab.preview().current, 1);
});

at("the words for a new slide make one: behind the caret, or at the end when the box was left", async () => {
  const s = await sits("en", { markdown: "# 甲\n", search: "?tab=text" });
  await s.tab.press(WORDS.en.more);
  assert.ok(document.activeElement === (s.tab.slideBox() as unknown), "one can type at once");
  await s.types("乙");
  await s.stored("# 甲\n\n---\n\n乙\n");
  s.at("# 甲".length);
  let kept = false;
  await s.tab.does(() => (s.tab.button(WORDS.en.more).props.onMouseDown as (e: object) => void)({ preventDefault() { kept = true; } }));
  assert.ok(kept, "the caret stays in the box when the words are pressed");
  await s.tab.press(WORDS.en.more);
  assert.equal(s.value(), "# 甲\n\n---\n\n---\n\n乙");
});

at("undo gives the empty slides back and saves that, redo brings the text again, from the box and from the buttons", async () => {
  const s = await sits();
  await s.write();
  await s.paste("一\n二");
  await s.stored("一\n\n二\n");
  await s.key("z");
  assert.equal(s.value(), "");
  await s.stored("");
  assert.ok(!s.tab.text().includes("没有存上"));
  assert.ok(s.tab.text().includes(WORDS.zh.wide), "the preview says how to start again");
  await s.key("z", true);
  assert.equal(s.value(), "一\n\n二");
  await s.stored("一\n\n二\n");
  await s.tab.press(WORDS.zh.undo);
  await s.stored("");
  await s.tab.press(WORDS.zh.redo);
  await s.stored("一\n\n二\n");
  await s.tab.does(() => s.tab.focus(null));
  await s.tab.key({ key: "z", ctrlKey: true });
  await s.stored("");
  await s.tab.key({ key: "z", ctrlKey: true, shiftKey: true });
  await s.stored("一\n\n二\n");
});

at("slides that were never written have no undo buttons", async () => {
  const s = await sits();
  assert.ok(!has(s, WORDS.zh.undo));
});

at("a blank line in the empty box is not a slide, and typing goes on in it", async () => {
  const s = await sits();
  await s.write();
  await s.types("\n");
  assert.equal(s.tab.search().includes("-1"), false);
  await s.types("字");
  assert.equal(s.value(), "\n字");
  await s.stored("字\n");
  assert.equal(s.tab.preview().current, undefined);
});

for (const [side, name] of [["mine", "用我的"], ["theirs", "用最新的"]] as const) at(`two people write the first words: the second is asked, and ${side} is what stays, with the other as a version`, async () => {
  const s = await sits();
  await s.write();
  await s.types("我的");
  await s.colleague("同事的\n");
  await asked(s);
  assert.deepEqual([s.value(), await s.saved()], ["我的", "同事的\n"]);
  await s.tab.press(name);
  await s.stored(side === "mine" ? "我的\n" : "同事的\n");
  assert.deepEqual((await db.select().from(deckVersions)).map((v) => v.markdown), [side === "mine" ? "同事的\n" : "我的\n"]);
});

at("somebody else's first words arrive while an input method composes: both are in the text, or the person is asked", async () => {
  const s = await sits();
  await s.write();
  await s.composes("ni'hao");
  await s.colleague("同事的\n", true);
  assert.equal(s.value(), "ni'hao");
  await s.composed("你好");
  let all = "";
  for (const end = Date.now() + 5000; !["你好", "同事的"].every((words) => all.includes(words));) {
    assert.ok(Date.now() < end, `somebody's words are gone: ${JSON.stringify(all)}`);
    await s.tab.does(() => new Promise((r) => setTimeout(r, 40)));
    all = await s.saved() + (has(s, "用我的") && has(s, "用最新的") ? s.value() : "");
  }
});

at("undone to nothing while somebody else changed the text: they are asked, and nothing makes no version", async () => {
  const s = await sits();
  await s.write();
  await s.types("我的");
  await s.stored("我的\n");
  await s.colleague("我的，同事改过\n");
  await s.key("z");
  await asked(s);
  await s.tab.press("用最新的");
  assert.equal(s.value(), "我的，同事改过");
  assert.deepEqual([await s.saved(), (await db.select().from(deckVersions)).length], ["我的，同事改过\n", 0]);
});

at("nothing in place of somebody else's words is chosen by a person, and theirs become a version", async () => {
  await sits("zh", { markdown: "同事的\n" });
  const { saveReportText } = await import("../app/(admin)/slides/actions");
  assert.ok((await saveReportText("d1", "", markOf("同事的\n"), { keepReplaced: true })).ok);
  assert.ok((await saveReportText("d1", "我的\n", markOf(""), { keepReplaced: true })).ok);
  assert.deepEqual((await db.select().from(deckVersions)).map((v) => v.markdown), ["同事的\n"], "of nothing there is no version");
});

at("who may only look sees no box and no way to write, also with the panel open", async () => {
  ACCESS.level = "view";
  try {
    const s = await sits();
    assert.ok(!has(s, WORDS.zh.write));
    await s.tab.press(WORDS.zh.advanced);
    assert.ok(!boxes(s) && s.tab.text().includes(WORDS.zh.none));
  } finally { ACCESS.level = "manage"; }
});

at("who may change the slides but not copy from them has no box, and is not told to write in one", async () => {
  const { docDefaults } = ACCESS;
  Object.assign(ACCESS, { level: "edit", docDefaults: { ...docDefaults, download: "manage" } });
  try {
    const s = await sits();
    assert.ok(s.tab.text().includes(WORDS.zh.plainWide) && !has(s, WORDS.zh.write));
  } finally { Object.assign(ACCESS, { level: "manage", docDefaults }); }
});

at("while the AI writes for somebody there is no box and no way to write; the words for the empty page say nothing of it either", async () => {
  const s = await sits(), real = globalThis.fetch;
  let held = true;
  globalThis.fetch = (async (url: string, init?: RequestInit) => (held && url.endsWith("/lock") ? Response.json({ state: "held", name: "乙", elapsedMs: 0, versionId: null }) : real(url, init))) as typeof fetch;
  await s.tab.reload();
  assert.ok(!has(s, WORDS.zh.write));
  await s.tab.press(WORDS.zh.advanced);
  assert.ok(!boxes(s) && s.tab.text().includes(WORDS.zh.none));
  held = false;
  await s.tab.reload();
  assert.ok(has(s, WORDS.zh.write));
});

at("an AI turn of somebody else starts while the first word is composed: the word stays in its box", async () => {
  const s = await sits(), real = globalThis.fetch;
  await s.write();
  await s.composes("ni'hao");
  globalThis.fetch = (async (url: string, init?: RequestInit) => (url.endsWith("/lock") ? Response.json({ state: "held", name: "乙", elapsedMs: 0, versionId: null }) : real(url, init))) as typeof fetch;
  try {
    await s.tab.does(() => window.dispatchEvent(new Event("focus")));
    for (const end = Date.now() + 5000; !s.tab.text().includes("乙 正在让 AI 修改");) { assert.ok(Date.now() < end, "the turn is not noticed"); await s.tab.does(() => new Promise((r) => setTimeout(r, 40))); }
    assert.equal(s.value(), "ni'hao");
  } finally { globalThis.fetch = real; }
});

for (const lang of ["zh", "en"] as const) at(`${lang}: after the AI failed one can write beside trying again`, async () => {
  const failed: StudioMessage = { id: "m1", role: "user", content: "写一份培训方案", slideIndex: null, attachments: [] };
  const w = WORDS[lang], s = await sits(lang, { messages: [failed] });
  assert.ok(s.tab.text().includes(w.failed));
  assert.ok(has(s, w.retry));
  await s.write();
  assert.ok(boxes(s));
});

for (const lang of ["zh", "en"] as const) test(`${lang}: a free page has no box, so its empty preview does not offer one, and names the same button`, async () => {
  await actAs("u1", async () => {
    await close();
    const w = WORDS[lang], tab = await openTab("page", {}, { lang });
    close = tab.leave;
    for (const words of [w.plainWide, w.plainPhone]) assert.ok(tab.text().includes(words), words);
    assert.ok(!tab.text().includes(w.write));
  });
});
