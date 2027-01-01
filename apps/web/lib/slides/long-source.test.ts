import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { pageUserMessage } from "../ai/page";
import { extractContent, UnreadableFile } from "../extract/text";
import { readSheets } from "../extract/sheets";
import { sentence } from "../i18n/errors";
import { runPageTurn, type PageTurnIo } from "../pages/run-page-turn";
import type { decks, orgs } from "../db/schema";
import { runTurn, type TurnIo } from "./run-turn";
import { MAX_SOURCE_CHARS, readOf, sourceBody, sourcesText } from "./source-text";
import type { SourceFile } from "./sources";

function makePages(count: number, charsPerPage: number, prefix: string): { page: number; text: string }[] {
  return Array.from({ length: count }, (_, i) => {
    const head = `${prefix} Q${i + 1}: `;
    return { page: i + 1, text: head + "a".repeat(Math.max(0, charsPerPage - head.length)) };
  });
}

const baseTurn = {
  message: "整理全部题目",
  reply: { earlier: [], uiLang: "zh" as const },
  author: { kind: "company" as const, name: "示例公司" },
  knowledge: { cards: [], omitted: 0 },
  signal: new AbortController().signal,
};

test("137-page ~148k-char document is sent in full to both slides and free pages", () => {
  assert.equal(MAX_SOURCE_CHARS, 800_000);
  const pages = makePages(137, 1080, "EXAM");
  const file: SourceFile = { id: "f-137", name: "exam-137.pdf", pages, sheets: null };
  const body = sourceBody(file);
  assert.ok(body.length > 148_000, `expected >148k chars, got ${body.length}`);

  const slidesPrompt = sourcesText([file]);
  assert.ok(slidesPrompt.includes("EXAM Q1:"), "slides prompt has page 1");
  assert.ok(slidesPrompt.includes("EXAM Q137:"), "slides prompt has page 137");
  assert.doesNotMatch(slidesPrompt, /后面的内容没有发送/);

  const pagePrompt = pageUserMessage({
    ...baseTurn,
    attachments: [{ id: file.id, name: file.name!, text: body, isImage: false }],
  });
  assert.ok(pagePrompt.includes("EXAM Q1:"), "page prompt has page 1");
  assert.ok(pagePrompt.includes("EXAM Q137:"), "page prompt has page 137");
  assert.doesNotMatch(pagePrompt, /后面的内容没有发送/);
});

test("two files: the second file is sent in full after a 148k-char first file", () => {
  const f1: SourceFile = { id: "f-1", name: "part1.pdf", pages: makePages(137, 1080, "PART1"), sheets: null };
  const f2: SourceFile = { id: "f-2", name: "part2.pdf", pages: makePages(25, 1100, "PART2"), sheets: null };

  const slidesPrompt = sourcesText([f1, f2]);
  assert.ok(slidesPrompt.includes("PART1 Q137:"));
  assert.ok(slidesPrompt.includes("PART2 Q1:"));
  assert.ok(slidesPrompt.includes("PART2 Q25:"));

  const pagePrompt = pageUserMessage({
    ...baseTurn,
    attachments: [f1, f2].map((f) => ({ id: f.id, name: f.name!, text: sourceBody(f), isImage: false })),
  });
  assert.ok(pagePrompt.includes("PART1 Q137:"));
  assert.ok(pagePrompt.includes("PART2 Q1:"));
  assert.ok(pagePrompt.includes("PART2 Q25:"));
});

test("duplicate files with identical content are sent only once", () => {
  const pages = makePages(10, 1000, "DUP");
  const f1: SourceFile = { id: "f-a", name: "same.pdf", pages, sheets: null };
  const f2: SourceFile = { id: "f-b", name: "same-copy.pdf", pages, sheets: null };

  const slidesPrompt = sourcesText([f1, f2]);
  assert.equal(slidesPrompt.split("DUP Q1:").length - 1, 1);

  const body = sourceBody(f1);
  const pagePrompt = pageUserMessage({
    ...baseTurn,
    attachments: [
      { id: "f-a", name: "same.pdf", text: body, isImage: false },
      { id: "f-b", name: "same-copy.pdf", text: body, isImage: false },
    ],
  });
  assert.equal(pagePrompt.split("DUP Q1:").length - 1, 1);
  assert.equal(readOf([f1, f2]).files, 1);
});

test("over 800k chars total: free page turn refuses without calling AI and names the file in zh and en", async () => {
  let aiCalls = 0;
  const io: PageTurnIo = {
    draft: async function* () { aiCalls++; yield ""; },
    edit: async () => { aiCalls++; throw new Error("should not call edit"); },
    rewrite: async function* () { aiCalls++; yield ""; },
    resolveImages: async () => { throw new Error("should not resolve images"); },
    save: async () => { throw new Error("should not save"); },
    reply: async () => { throw new Error("should not reply"); },
    whyNotStart: async () => null,
    charge: async () => { throw new Error("should not charge"); },
    acquire: async () => true,
    release: async () => {},
    log: async () => {},
    cards: async () => [],
    current: async () => null,
    holder: async () => null,
    clock: { now: () => 0, deadline: () => new AbortController().signal },
  };
  const outcome = await runPageTurn({
    deck: { id: "d1", orgId: "o1", title: "测试", lang: "zh-CN" } as typeof decks.$inferSelect,
    userId: "u1",
    message: "写一页",
    turnId: "t1",
    replyContext: { earlier: [], uiLang: "zh" },
    author: { kind: "company", name: "示例公司" },
    attachments: [
      { id: "a", name: "first.pdf", text: "x".repeat(500_000), isImage: false },
      { id: "b", name: "overflow-book.pdf", text: "y".repeat(350_000), isImage: false },
    ],
    read: { files: 2, read: 2 },
    signal: new AbortController().signal,
    onEvent: () => {},
  }, io);

  assert.equal(aiCalls, 0);
  assert.equal(outcome.status, "failed");
  if (outcome.status === "failed") {
    assert.ok(sentence("zh", outcome.message).includes("overflow-book.pdf"));
    assert.ok(sentence("en", outcome.message).includes("overflow-book.pdf"));
  }
});

test("over 800k chars total: slides turn refuses without calling AI and names the file in zh and en", async () => {
  let aiCalls = 0;
  const io: TurnIo = {
    stream: async function* () { aiCalls++; yield ""; },
    save: async () => { throw new Error("should not save"); },
    reply: async () => { throw new Error("should not reply"); },
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => { throw new Error("should not charge"); },
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: { id: "d1", theme: "default", lang: "zh-CN", title: "汇报", markdown: "" } as typeof decks.$inferSelect,
    org: { id: "o1", name: "示例公司", brand: {}, settings: {} } as typeof orgs.$inferSelect,
    userId: "u1",
    turnId: "t1",
    message: "做汇报",
    slideIndex: null,
    uiLang: "zh",
    slides: [],
    page: false,
    stored: [],
    data: { values: {}, charts: {} },
    sources: [
      { id: "a", name: "first.pdf", pages: [{ page: 1, text: "x".repeat(500_000) }], sheets: null },
      { id: "b", name: "second-huge.pdf", pages: [{ page: 1, text: "y".repeat(350_000) }], sheets: null },
    ],
    mayAsk: true,
    signal: new AbortController().signal,
  }, io);

  assert.equal(aiCalls, 0);
  assert.equal(outcome.status, "failed");
  if (outcome.status === "failed") {
    assert.ok(sentence("zh", outcome.message).includes("second-huge.pdf"));
    assert.ok(sentence("en", outcome.message).includes("second-huge.pdf"));
  }
});

test("spreadsheet exceeding 50,000 cells is refused with UnreadableFile instead of silently truncated", async () => {
  const rows = ["a,b"];
  for (let i = 0; i < 25_005; i++) rows.push(`r${i},${i}`);
  const csv = rows.join("\n");

  assert.throws(
    () => readSheets(csv),
    (e: unknown) => e instanceof UnreadableFile && sentence("zh", e.said).includes("50000") && sentence("en", e.said).includes("50000"),
  );
  await assert.rejects(
    extractContent(new TextEncoder().encode(csv), "huge.csv"),
    (e: unknown) => e instanceof UnreadableFile,
  );
});
