import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits, extractDocument } from "../pages/patch";
import { BADGE_LABELS } from "../pages/frame";
import { findSlots } from "../pages/slots";
import { parseQuestions } from "../pages/survey";
import { DRAFT_SYSTEM, EDIT_SYSTEM, PAGE_EDIT_TOKENS, REWRITE_SYSTEM, draftPage, editPage, pageReply, pageUserMessage } from "./page";

const turn = { message: "写一页", reply: { earlier: [], uiLang: "zh" as const }, author: { kind: "company" as const, name: "小王家具厂" }, attachments: [], knowledge: { cards: [], omitted: 0 }, signal: new AbortController().signal };

test("mock draft streams a whole page with one image to draw and a reply", async () => {
  let out = "";
  for await (const part of draftPage(turn)) if (typeof part === "string") out += part;
  const html = extractDocument(out);
  assert.ok(html);
  assert.deepEqual(findSlots(html).map((s) => s.kind), ["gen"]);
  assert.ok(pageReply(out).text.length > 0);
});

test("mock edit recolours the heading and applies again to its own result", async () => {
  let out = "";
  for await (const part of draftPage(turn)) if (typeof part === "string") out += part;
  let html = extractDocument(out)!;
  for (let i = 0; i < 2; i++) {
    const answer = await editPage({ pageId: "p", ...turn, html });
    assert.equal(answer.mode, "patch");
    const applied = answer.mode === "patch" ? applyEdits(html, answer.edits) : null;
    assert.ok(applied?.ok);
    html = applied.html;
  }
  // theme-lint:off — fixture of the mock edit
  assert.equal((html.match(/<h1 style="color:#2563eb">/g) ?? []).length, 1);
  // theme-lint:on
});

test("pageReply reads the note after the document only", () => {
  assert.deepEqual(pageReply(`<html><p>&lt;reply&gt;</p></html>\n<reply> 好了 </reply>`), { text: "好了", lang: null });
  assert.deepEqual(pageReply(`<html></html>`), { text: "", lang: null });
});

test("pageReply finds the note after a page with dotted capital I", () => {
  assert.deepEqual(pageReply(`<html><p>${"İ".repeat(12)}</p></html>\n<reply>好了</reply>`), { text: "好了", lang: null });
});

test("every page prompt carries the questions contract", () => {
  for (const prompt of [DRAFT_SYSTEM, EDIT_SYSTEM, REWRITE_SYSTEM]) {
    assert.match(prompt, /<div data-wd-survey>/);
    assert.match(prompt, /<fieldset data-wd-question="[a-z0-9_-]+">/);
    assert.match(prompt, /type="radio"/);
    assert.match(prompt, /type="checkbox"/);
    assert.match(prompt, /Do not write a name field, a submit button/);
    assert.match(prompt, /keep the data-wd-question IDs and option values/);
  }
});

test("every page prompt generates images only when explicitly asked, preserves uploads, calls them AI-generated, and keeps badge labels", () => {
  for (const prompt of [DRAFT_SYSTEM, EDIT_SYSTEM, REWRITE_SYSTEM]) {
    assert.doesNotMatch(prompt, /only where a picture helps the reader/i);
    assert.doesNotMatch(prompt, /picture to be drawn|drawn ones/i);
    assert.match(prompt, /AI-generated image.*data-wd-gen/i);
    assert.match(prompt, /only when the employee explicitly asks for an image/i);
    assert.match(prompt, /otherwise add none/i);
    assert.match(prompt, /call it an AI-generated image, not a drawn picture/i);
    assert.match(prompt, /<img data-wd-file="ID"/);
    assert.match(prompt, /<img data-wd-img="/);
  }
  assert.deepEqual(BADGE_LABELS, { zh: "AI 生成", en: "AI generated" });
});

test("a change keeps the page's language; only a first draft follows the message", () => {
  assert.match(DRAFT_SYSTEM, /in the language of the employee's message/);
  for (const prompt of [EDIT_SYSTEM, REWRITE_SYSTEM]) {
    assert.match(prompt, /Keep the page in the language it is written in/);
    assert.doesNotMatch(prompt, /in the language of the employee's message/);
  }
});

test("the questions example in the prompt parses into the questions it shows", () => {
  const example = DRAFT_SYSTEM.slice(DRAFT_SYSTEM.indexOf("<div data-wd-survey>"));
  assert.deepEqual(parseQuestions(example).map((q) => [q.id, q.multiple, q.options.map((o) => o.label)]), [
    ["budget", false, ["50k", "120k"]],
    ["channels", true, ["Email", "Ads"]],
  ]);
});

test("pageReply takes the language the note is marked with out of the note", () => {
  const after = (tail: string) => pageReply(`<html><p><reply-lang>fr</reply-lang></p></html>\n${tail}`);
  for (const tail of ["<reply-lang>zh-CN</reply-lang>\n<reply>好了</reply>", "<reply-lang>zh-CN\n<reply>好了</reply>", "<reply><reply-lang>zh-CN</reply-lang>\n好了</reply>"]) {
    assert.deepEqual(after(tail), { text: "好了", lang: "zh-CN" }, tail);
  }
  assert.deepEqual(after("<reply-lang></reply-lang><reply>好了</reply>"), { text: "好了", lang: null });
});

test("free-page patch edits allow up to 32,000 output tokens", () => {
  assert.equal(PAGE_EDIT_TOKENS, 32000);
});

test("EDIT_SYSTEM defines answer, patch, and rewrite modes including mixed, ambiguous, and remaining-image cases", () => {
  assert.match(EDIT_SYSTEM, /"answer"/);
  assert.match(EDIT_SYSTEM, /"patch"/);
  assert.match(EDIT_SYSTEM, /"rewrite"/);
  assert.match(EDIT_SYSTEM, /unclear/i);
  assert.match(EDIT_SYSTEM, /both asks a question and|question and.*change/i);
  assert.match(EDIT_SYSTEM, /data-wd-gen/);
});

test("mock edit distinguishes Chinese/English questions, edits, mixed, ambiguous, and remaining images", async () => {
  let out = "";
  for await (const part of draftPage(turn)) if (typeof part === "string") out += part;
  const htmlWithGen = extractDocument(out)!;
  const htmlNoGen = htmlWithGen.replace(/<img[^>]*data-wd-gen[^>]*>/, "");

  for (const [message, uiLang] of [
    ["有多少题", "zh"],
    ["这里一共几个问题？", "zh"],
    ["How many questions are there?", "en"],
    ["What does this page cover?", "en"],
  ] as const) {
    const res = await editPage({ pageId: "p", ...turn, message, reply: { earlier: [], uiLang }, html: htmlWithGen });
    assert.equal(res.mode, "answer", `pure question should be answer: ${message}`);
    assert.ok(res.reply.length > 0, `pure question should have reply: ${message}`);
  }

  for (const [message, uiLang] of [
    ["标题是不是有点小", "zh"],
    ["价格感觉太高了", "zh"],
    ["Is the title too small?", "en"],
    ["The intro feels a bit long", "en"],
  ] as const) {
    const res = await editPage({ pageId: "p", ...turn, message, reply: { earlier: [], uiLang }, html: htmlNoGen });
    assert.equal(res.mode, "answer", `ambiguous should be answer: ${message}`);
    assert.match(res.reply, /[?？]/, `ambiguous reply should ask a confirming question: ${message}`);
  }

  for (const [message, uiLang] of [
    ["把标题改成蓝色", "zh"],
    ["Change the heading to blue", "en"],
    ["有多少题？顺便把标题改成蓝色", "zh"],
    ["How many questions are there? Also make the heading blue", "en"],
  ] as const) {
    const res = await editPage({ pageId: "p", ...turn, message, reply: { earlier: [], uiLang }, html: htmlNoGen });
    assert.equal(res.mode, "patch", `edit or mixed should be patch: ${message}`);
    assert.ok(res.mode === "patch" && res.edits.length > 0, `edit or mixed should include edits: ${message}`);
  }

  for (const [message, uiLang] of [
    ["生成剩下的图", "zh"],
    ["generate the remaining images", "en"],
  ] as const) {
    const res = await editPage({ pageId: "p", ...turn, message, reply: { earlier: [], uiLang }, html: htmlWithGen });
    assert.equal(res.mode, "patch", `remaining images should be patch: ${message}`);
    assert.equal(res.mode === "patch" ? res.edits.length : -1, 0, `remaining images should have empty edits: ${message}`);
  }
});

test("pageUserMessage carries recent conversation history for short follow-ups without re-running old requests", () => {
  const history = [
    { role: "user" as const, content: "最早一轮旧要求" },
    { role: "assistant" as const, content: "最早一轮旧回复" },
    { role: "user" as const, content: "做一个产品页" },
    { role: "assistant" as const, content: "已做好初稿。" },
    { role: "user" as const, content: "加个价格表" },
    { role: "assistant" as const, content: "已加上价格表。" },
    { role: "user" as const, content: "标题是不是有点小" },
    { role: "assistant" as const, content: "当前标题是 40px，需要我帮你改大吗？" },
  ];
  const prompt = pageUserMessage({ ...turn, message: "好", html: "<h1 style='font-size:40px'>Hi</h1>", history });
  assert.match(prompt, /Recent conversation/i);
  assert.match(prompt, /标题是不是有点小/);
  assert.match(prompt, /需要我帮你改大吗？/);
  assert.match(prompt, /do not re-apply earlier requests/i);
  assert.doesNotMatch(prompt, /最早一轮旧要求/);
});

test("mock edit handles short follow-ups after a clarifying question (yes edits, no keeps answer-only)", async () => {
  let out = "";
  for await (const part of draftPage(turn)) if (typeof part === "string") out += part;
  const htmlNoGen = extractDocument(out)!.replace(/<img[^>]*data-wd-gen[^>]*>/, "");
  const history = [
    { role: "user" as const, content: "标题是不是有点小" },
    { role: "assistant" as const, content: "目前保持的是默认设置，需要我帮你修改页面吗？" },
  ];

  for (const [message, uiLang] of [["好", "zh"], ["改吧", "zh"], ["Yes", "en"]] as const) {
    const res = await editPage({ pageId: "p", ...turn, message, reply: { earlier: ["标题是不是有点小"], uiLang }, html: htmlNoGen, history });
    assert.equal(res.mode, "patch", `short confirm after question should edit: ${message}`);
    assert.ok(res.mode === "patch" && res.edits.length > 0, `short confirm should produce edits: ${message}`);
  }

  for (const [message, uiLang] of [["不用了", "zh"], ["先不改", "zh"], ["No thanks", "en"]] as const) {
    const res = await editPage({ pageId: "p", ...turn, message, reply: { earlier: ["标题是不是有点小"], uiLang }, html: htmlNoGen, history });
    assert.equal(res.mode, "answer", `short decline after question should stay answer-only: ${message}`);
  }
});
