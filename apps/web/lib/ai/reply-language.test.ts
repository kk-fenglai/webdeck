import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { DRAFT_SYSTEM, EDIT_SYSTEM, REWRITE_SYSTEM, pageUserMessage } from "./page";
import { PLAIN_REPLY, REPLY_LANGUAGE, addedTextLang, type ReplyContext } from "./reply-language";
import { PAGE_SYSTEM, REPORT_SYSTEM, reportMessages, type ReportStreamOpts } from "./slides";

const author = { kind: "company" as const, name: "Acme" };
const knowledge = { cards: [], omitted: 0 };
const none: ReplyContext = { earlier: [], uiLang: "en" };

const slides = (instruction: string, o: Partial<ReportStreamOpts> = {}) => reportMessages({
  orgId: "o", deckId: "d", userId: "u", theme: "vault", lang: "en", page: true, author, history: [], instruction, reply: none,
  markdown: "", data: { values: {}, charts: {} }, slideIndex: null, sources: [], knowledge, ...o,
}).at(-1)!.content;
const freePage = (message: string, html?: string, reply = none) => pageUserMessage({ message, reply, author, attachments: [], knowledge, html, call: { signal: new AbortController().signal } });

test("every prompt that writes a reply asks once for plain words without placeholder marks", () => {
  for (const prompt of [REPORT_SYSTEM, PAGE_SYSTEM, DRAFT_SYSTEM, REWRITE_SYSTEM, EDIT_SYSTEM]) assert.equal(prompt.split(PLAIN_REPLY).length, 2);
});

test("every prompt that writes a reply carries the one reply-language rule, and no other", () => {
  for (const prompt of [REPORT_SYSTEM, PAGE_SYSTEM, DRAFT_SYSTEM, REWRITE_SYSTEM, EDIT_SYSTEM]) {
    assert.equal(prompt.split(REPLY_LANGUAGE).length, 2);
    assert.doesNotMatch(prompt.replace(REPLY_LANGUAGE, ""), /language of the slides|<reply> is in the|note to the employee in the/);
  }
});

const cases = [
  { name: "a Chinese request about an English page", instruction: "把标题改成 Smart Factory", first: "用英文写一份智能工厂方案", markdown: "# Factory plan", html: `<html lang="en"><h1>Factory plan</h1></html>` },
  { name: "an English request about a Chinese page", instruction: "Change the title to 智能工厂", first: "Write a factory proposal in Chinese", markdown: "# 工厂方案", html: `<html lang="zh-CN"><h1>工厂方案</h1></html>` },
  { name: "a Chinese request about a Chinese page", instruction: "标题短一点", first: "写一份智能工厂方案", markdown: "# 工厂方案", html: `<html lang="zh-CN"><h1>工厂方案</h1></html>` },
  { name: "an English request about an English page", instruction: "Shorten the title", first: "Write a factory proposal", markdown: "# Factory plan", html: `<html lang="en"><h1>Factory plan</h1></html>` },
];

for (const c of cases) {
  test(`${c.name}: the request ends the prompt as the text the reply follows, and the page's language is told apart`, () => {
    for (const slideIndex of [null, 0]) {
      const sent = slides(c.instruction, { markdown: c.markdown, slideIndex });
      assert.ok(sent.endsWith(`\n\nInstruction: ${c.instruction}`));
      assert.match(sent, /^Page language: the language the current page is written in, whatever language the instruction is in\./);
    }
    assert.match(slides(c.first), /^Page language: the language the instruction at the end is written in, unless it asks for another one\./);
    assert.ok(slides(c.first).endsWith(`\n\nInstruction: ${c.first}`));
    assert.ok(freePage(c.first).endsWith(`\n\nInstruction: ${c.first}`));
    assert.ok(freePage(c.instruction, c.html).endsWith(`\n\nInstruction: ${c.instruction}`));
  });
}

test("a request too short to tell its language comes with the latest earlier messages and the interface language", () => {
  const reply: ReplyContext = { earlier: ["最早的一条", "1", "2", "3", "写一份英文方案", "x".repeat(4000)], uiLang: "zh" };
  for (const sent of [slides("OK", { reply }), freePage("OK", "<html></html>", reply)]) {
    assert.match(sent, /Interface language: Chinese\nEarlier messages, oldest first: \["1","2","3","写一份英文方案","x{200}"\]\n\nInstruction: OK$/);
  }
  for (const sent of [slides("OK"), freePage("OK")]) assert.match(sent, /Interface language: English\nEarlier messages, oldest first: none\n/);
});

test("added words are Chinese under a Chinese reply and English under any other; without a usable code the interface decides", () => {
  for (const uiLang of ["zh", "en"] as const) {
    for (const code of ["zh-CN", "zh", "zh_TW", "ZH"]) assert.equal(addedTextLang(code, uiLang), "zh", code);
    for (const code of ["en", "en-US", "de", "ja"]) assert.equal(addedTextLang(code, uiLang), "en", code);
    for (const code of [null, "", "Chinese", "中文", "und", "12"]) assert.equal(addedTextLang(code, uiLang), uiLang, String(code));
  }
});
