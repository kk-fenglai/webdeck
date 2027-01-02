import "../connector/test-env";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { LengthFinishReasonError } from "openai/core/error";
import OpenAI from "openai";
import type { StreamEnd } from "../ai/client";
import type { decks } from "../db/schema";
import { UserError } from "../errors";
import { msg } from "../i18n/errors";
import { runPageTurn, type PageEvent, type PageTurnIo } from "./run-page-turn";

const DOC = `<!DOCTYPE html><html><head><title>Q3 总结</title></head><body><h1 style="color:red">Q3</h1></body></html>`;
const end = (stop: StreamEnd["stop"] = "complete"): StreamEnd => ({ stop, usage: { input_tokens: 10, output_tokens: 20 } });
type Part = string | StreamEnd;
type EditAnswer = Awaited<ReturnType<PageTurnIo["edit"]>>;

const deck = { id: "deck-1", orgId: "org-1", title: "写一页 Q3 总结", lang: "zh-CN" } as typeof decks.$inferSelect;

/** One lock shared by every turn given it: free, or held by one user until released. */
function fakeLock() {
  let holder: string | null = null;
  return {
    acquire: async (_deckId: string, userId: string, o: { renew: boolean }) => {
      if (holder && !(o.renew && holder === userId)) return false;
      holder = userId;
      return true;
    },
    release: async (_deckId: string, userId: string) => { if (holder === userId) holder = null; },
  };
}

type Stream = Part[] | ((signal: AbortSignal) => AsyncGenerator<Part>);

/** A turn clock that reads `t` and whose deadline fires only when the test calls `expire`. */
function fakeClock() {
  const deadline = new AbortController();
  const c = { t: 0, budget: 0, now: () => c.t, deadline: (ms: number) => { c.budget = ms; return deadline.signal; }, expire: () => deadline.abort() };
  return c;
}

function turn(o: {
  current?: string | null; draft?: Stream; rewrite?: Part[]; edit?: EditAnswer | Error | ((signal: AbortSignal) => Promise<EditAnswer>);
  acquire?: (n: number, renew: boolean) => boolean; lock?: ReturnType<typeof fakeLock>;
  signal?: AbortSignal; beforeSave?: () => void; clock?: ReturnType<typeof fakeClock>;
  lockHeld?: boolean; onImages?: (signal: AbortSignal) => void; over?: number; used?: Awaited<ReturnType<PageTurnIo["resolveImages"]>>["used"]; message?: string; uiLang?: "zh" | "en";
} = {}) {
  const calls: string[] = [];
  const events: PageEvent[] = [];
  const saved: { html: string; note: string; base: string | null; reply: string | undefined; notices: string[] | undefined; lang: string | null | undefined }[] = [];
  const replied: { deckId: string; slideIndex: number | null; reply: string }[] = [];
  const released: string[] = [];
  const logs: Parameters<PageTurnIo["log"]>[0][] = [];
  const imageCalls: { html: string; files: ReadonlySet<string>; generate: boolean; signal: AbortSignal }[] = [];
  const takes: boolean[] = [];
  let acquires = 0;
  const stream = (name: string, parts: Stream | undefined) => async function* (a: { signal: AbortSignal }) {
    calls.push(name);
    assert.ok(parts, `${name} was not expected`);
    yield* typeof parts === "function" ? parts(a.signal) : parts;
  };
  const io: PageTurnIo = {
    draft: stream("draft", o.draft),
    rewrite: stream("rewrite", o.rewrite),
    edit: async (a) => {
      calls.push("edit");
      assert.ok(o.edit, "edit was not expected");
      if (o.edit instanceof Error) throw o.edit;
      return typeof o.edit === "function" ? o.edit(a.signal) : o.edit;
    },
    resolveImages: async (r) => {
      imageCalls.push({ html: r.html, files: r.files, generate: r.generate, signal: r.signal });
      o.onImages?.(r.signal);
      r.onProgress?.(0, 1);
      r.onProgress?.(1, 1);
      return { html: r.html, generated: o.over ? 0 : 1, uploaded: 0, leftover: o.over ? 0 : 2, over: o.over ?? 0, failed: 0, used: o.used ?? [] };
    },
    save: async (_deck, html, _userId, note, base, reply, lang) => {
      o.beforeSave?.();
      saved.push({ html, note, base, reply: reply?.text, notices: reply?.notices, lang });
      return { versionId: "v-new", version: 2 };
    },
    reply: async (r) => {
      o.beforeSave?.();
      replied.push({ deckId: r.deckId, slideIndex: r.slideIndex, reply: r.reply });
    },
    acquire: async (deckId, userId, a) => (takes.push(a.renew), o.lock ? o.lock.acquire(deckId, userId, a) : o.acquire ? o.acquire(++acquires, a.renew) : true),
    release: async (deckId, userId) => { released.push(deckId); await o.lock?.release(deckId, userId); },
    log: async (row) => { logs.push(row); },
    cards: async () => [],
    current: async () => (o.current == null ? null : { versionId: "v-base", html: o.current }),
    whyNotStart: async () => null, charge: async () => null,
    holder: async () => "王小明",
    clock: o.clock ?? fakeClock(),
  };
  const outcome = runPageTurn({
    deck, userId: "user-1", turnId: "m-1", read: { files: 0, read: 0 }, message: o.message ?? "标题大一点，换成蓝色", replyContext: { earlier: [], uiLang: o.uiLang ?? "zh" }, author: { kind: "company", name: "小王家具厂" },
    attachments: [{ id: "f-1", name: "logo.png", text: "a logo", isImage: true }],
    signal: o.signal ?? new AbortController().signal, onEvent: (e) => events.push(e), lockHeld: o.lockHeld,
  }, io);
  return { outcome, calls, events, saved, replied, released, logs, imageCalls, takes };
}

test("the first turn drafts the whole page, fills images and saves it", async () => {
  const t = turn({ draft: [DOC.slice(0, 30), DOC.slice(30) + "\n<reply>写好了</reply>", end()] });
  const out = await t.outcome;
  assert.deepEqual(out, { status: "saved", notices: [], versionId: "v-new", receipt: null });
  assert.deepEqual(t.calls, ["draft"]);
  assert.equal(t.saved.length, 1);
  assert.equal(t.saved[0].html, DOC);
  assert.equal(t.saved[0].note, "标题大一点，换成蓝色");
  assert.equal(t.saved[0].base, null, "a first draft expects no version yet");
  assert.ok(t.saved[0].reply?.startsWith("写好了"));
  assert.deepEqual([...t.imageCalls[0].files], ["f-1"], "only files linked to the page may fill a slot");
  assert.ok(t.events.some((e) => e.type === "progress" && e.chars > 0));
  assert.deepEqual(t.events.find((e) => e.type === "images"), { type: "images", generated: 1, leftover: 2, failed: 0 });
  assert.ok(t.events.some((e) => e.type === "reply"));
  assert.deepEqual(t.events.filter((e) => e.type !== "progress").map((e) => e.type), ["drawing", "drawing", "images", "saving", "reply"]);
  assert.equal(t.logs.length, 1);
  assert.equal(t.logs[0].kind, "page");
  assert.deepEqual(t.released, ["deck-1"]);
});

test("an edit with valid replacements saves the patched page without a rewrite", async () => {
  const t = turn({ current: DOC, edit: { mode: "patch", edits: [{ find: "color:red", replace: "color:blue" }], reply: "改成蓝色了", replyLang: "zh-CN", usage: null } });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls, ["edit"]);
  assert.equal(t.saved[0].html, DOC.replace("color:red", "color:blue"));
  assert.equal(t.saved[0].base, "v-base", "the save is checked against the version the turn read");
  assert.ok(t.saved[0].reply?.startsWith("改成蓝色了"));
});

test("an edit whose text is not unique falls back to exactly one rewrite", async () => {
  const doubled = DOC.replace("<h1", "<p>Q3</p><h1");
  const rewritten = DOC.replace("color:red", "color:navy");
  const t = turn({ current: doubled, edit: { mode: "patch", edits: [{ find: "Q3<", replace: "Q4<" }], reply: "", replyLang: null, usage: null }, rewrite: [rewritten, end()] });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls, ["edit", "rewrite"]);
  assert.equal(t.saved[0].html, rewritten);
});

test("an edit that asks for a rewrite gets one", async () => {
  const t = turn({ current: DOC, edit: { mode: "rewrite", reply: "", usage: null }, rewrite: [DOC, end()] });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls, ["edit", "rewrite"]);
});

test("a rewrite without </html> fails and saves nothing", async () => {
  const t = turn({ current: DOC, edit: { mode: "rewrite", reply: "", usage: null }, rewrite: ["<!DOCTYPE html><html><body><h1>cut", end()] });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.incomplete") });
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
});

test("an edit cut off at its token limit falls back to a rewrite", async () => {
  const rewritten = DOC.replace("color:red", "color:navy");
  const t = turn({ current: DOC, edit: new LengthFinishReasonError(), rewrite: [rewritten, end()] });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls, ["edit", "rewrite"]);
  assert.equal(t.saved[0].html, rewritten);
});

test("a rewrite cut off at its token limit asks for smaller requests and saves nothing", async () => {
  const t = turn({ current: DOC, edit: new LengthFinishReasonError(), rewrite: ["<!DOCTYPE html><html><body><h1>cut", end("truncated")] });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.tooBig") });
  assert.deepEqual(t.calls, ["edit", "rewrite"]);
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
});

test("a lock held by someone else fails without calling the model", async () => {
  const t = turn({ acquire: () => false, draft: [DOC, end()] });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("page.busyBy", { name: "王小明" }) });
  assert.deepEqual(t.calls, []);
  assert.equal(t.saved.length, 0);
});

test("the first take is strict and the renewal before saving is not", async () => {
  const seen: boolean[] = [];
  const t = turn({ acquire: (_n, renew) => { seen.push(renew); return true; }, draft: [DOC, end()] });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(seen, [false, true]);
});

test("a lock lost before saving fails the turn without saving", async () => {
  const t = turn({ acquire: (n) => n === 1, draft: [DOC, end()] });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("page.busyBy", { name: "王小明" }) });
  assert.equal(t.saved.length, 0);
});

test("the lock is released after a model error", async () => {
  const t = turn({ current: DOC, edit: new OpenAI.APIError(undefined, { message: "Network connection lost." }, undefined, undefined) });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.interrupted") });
  assert.deepEqual(t.released, ["deck-1"]);
  assert.deepEqual(t.logs.map((l) => [l.status, l.error]), [["failed", msg("ai.interrupted")]]);
});

test("a draft the provider breaks off is reported in words, and logged on the server once with how far it got", async (c) => {
  const log = c.mock.method(console, "error", () => {});
  const t = turn({ draft: async function* () { yield "<!DOCTYPE html>"; throw new OpenAI.APIError(undefined, { message: "Network connection lost.", code: 502 }, undefined, undefined); } });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.interrupted") });
  assert.deepEqual(t.logs.map((l) => l.error), [msg("ai.interrupted")]);
  assert.equal(log.mock.callCount(), 1);
  const line = JSON.parse(log.mock.calls[0].arguments[1] as string);
  assert.deepEqual([line.stage, line.deck, line.chars, line.http, line.code, line.message], ["draft", "deck-1", 15, "stream", 502, undefined]);
});

test("the lock is released when saving throws", async () => {
  const t = turn({ draft: [DOC, end()], beforeSave: () => { throw new Error("db down"); } });
  const out = await t.outcome;
  assert.equal(out.status, "failed");
  assert.deepEqual(t.released, ["deck-1"]);
});

test("an aborted turn saves nothing", async () => {
  const abort = new AbortController();
  const t = turn({ draft: [DOC.slice(0, 20), DOC.slice(20), end()], signal: abort.signal });
  abort.abort();
  assert.deepEqual(await t.outcome, { status: "aborted" });
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
});

test("a second turn by the same user while the first runs fails without calling the model", async () => {
  const lock = fakeLock();
  let finish!: () => void;
  const gate = new Promise<void>((r) => { finish = r; });
  const first = turn({ lock, draft: async function* () { yield DOC; await gate; yield end(); } });
  await new Promise((r) => setTimeout(r, 0));
  const second = turn({ lock, draft: [DOC, end()] });
  assert.deepEqual(await second.outcome, { status: "failed", message: msg("page.busyBy", { name: "王小明" }) });
  assert.deepEqual(second.calls, []);
  assert.deepEqual(second.released, [], "a turn that never held the lock does not release it");
  finish();
  assert.equal((await first.outcome).status, "saved");
  assert.equal(first.saved.length + second.saved.length, 1);
});

test("a page that got a new version meanwhile saves nothing", async () => {
  const t = turn({
    current: DOC, edit: { mode: "patch", edits: [{ find: "color:red", replace: "color:blue" }], reply: "", replyLang: null, usage: null },
    beforeSave: () => { throw new UserError(msg("page.stale")); },
  });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("save.refused", { reason: msg("page.stale") }) });
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
});

test("a turn aborted mid-stream saves nothing, logs the call and releases the lock", async () => {
  const abort = new AbortController();
  const t = turn({
    signal: abort.signal,
    draft: async function* (signal) {
      yield DOC.slice(0, 20);
      abort.abort();
      signal.throwIfAborted();
      yield DOC.slice(20);
      yield end();
    },
  });
  assert.deepEqual(await t.outcome, { status: "aborted" });
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
  assert.deepEqual(t.logs.map((l) => [l.status, l.error]), [["failed", msg("aborted")]]);
});

const TOO_SLOW = msg("timeout");
const GEN_PAGE = DOC.replace("</h1>", `</h1><img data-wd-gen="a chart" alt="">`);
const emptyPatch: EditAnswer = { mode: "patch", edits: [], reply: "", replyLang: null, usage: null };

test("a turn gets about 280 seconds, and draws images when enough of it is left", async () => {
  const clock = fakeClock();
  const t = turn({ clock, draft: [DOC, end()] });
  assert.equal((await t.outcome).status, "saved");
  assert.ok(clock.budget >= 270_000 && clock.budget <= 285_000, `${clock.budget}`);
  assert.equal(t.imageCalls[0].generate, true);
});

test("a page still streaming at the deadline is stopped and nothing is saved", async () => {
  const clock = fakeClock();
  const t = turn({
    clock,
    draft: async function* (signal) {
      yield DOC.slice(0, 20);
      clock.expire();
      signal.throwIfAborted();
      yield DOC.slice(20);
      yield end();
    },
  });
  assert.deepEqual(await t.outcome, { status: "failed", message: TOO_SLOW });
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
  assert.deepEqual(t.logs.map((l) => [l.status, l.error]), [["failed", msg("timeout")]]);
});

test("an edit call cut off by the deadline fails the turn with the same message", async () => {
  const clock = fakeClock();
  const t = turn({
    clock, current: DOC,
    edit: (signal) => { clock.expire(); return Promise.reject(signal.reason); },
  });
  assert.deepEqual(await t.outcome, { status: "failed", message: TOO_SLOW });
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.calls, ["edit"]);
});

test("with too little time left, images are not drawn and the page is saved with them left over", async () => {
  const clock = fakeClock();
  const t = turn({ clock, draft: async function* () { clock.t = 160_000; yield DOC; yield end(); } });
  assert.equal((await t.outcome).status, "saved");
  assert.equal(t.imageCalls[0].generate, false);
  assert.match(t.saved[0].reply ?? "", /还有 2 处图片没有生成/);
});

test("an empty patch on a page with images still to draw skips the rewrite and draws them", async () => {
  const t = turn({ current: GEN_PAGE, edit: emptyPatch });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls, ["edit"]);
  assert.equal(t.imageCalls[0].html, GEN_PAGE);
  assert.equal(t.saved[0].html, GEN_PAGE);
});

test("an empty patch on a page with nothing left to draw is rewritten", async () => {
  const t = turn({ current: DOC, edit: emptyPatch, rewrite: [DOC, end()] });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls, ["edit", "rewrite"]);
});

test("a turn whose caller already holds the lock only renews it, and still releases it", async () => {
  const t = turn({ lockHeld: true, draft: [DOC, end()] });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.takes, [true], "no strict take: the caller took the lock before storing the message");
  assert.deepEqual(t.released, ["deck-1"]);
});

test("images stop at the turn's deadline, and the page is still saved with what was drawn", async () => {
  const clock = fakeClock();
  const t = turn({ clock, draft: [DOC, end()], onImages: (signal) => { clock.expire(); assert.ok(signal.aborted, "the image phase sees the deadline"); } });
  assert.equal((await t.outcome).status, "saved");
  assert.equal(t.saved.length, 1);
});

test("a page the AI writes whole takes the language on its <html>; a change to a part of it takes none", async () => {
  const named = (lang: string) => DOC.replace("<html>", `<html lang="${lang}">`);
  const draft = async (doc: string) => { const t = turn({ draft: [doc, end()] }); await t.outcome; return t.saved[0].lang; };
  assert.equal(await draft(named("en-US")), "en");
  assert.equal(await draft(named("zh")), "zh-CN");
  assert.equal(await draft(named("English")), null);
  assert.equal(await draft(DOC), null);
  const rewrite = turn({ current: named("zh-CN"), edit: { mode: "rewrite", reply: "", usage: null }, rewrite: [named("de"), end()] });
  await rewrite.outcome;
  assert.equal(rewrite.saved[0].lang, "de");
  const patch = async (find: string, replace: string) => {
    const t = turn({ current: named("zh-CN"), edit: { mode: "patch", edits: [{ find, replace }], reply: "", replyLang: null, usage: null } });
    await t.outcome;
    return t.saved[0].lang;
  };
  assert.equal(await patch("color:red", "color:blue"), null);
  assert.equal(await patch('lang="zh-CN"', 'lang="en"'), "en");
});

const ZH_NOTE = "这次生成了 1 张图；还有 2 处图片没有生成，说一句\"生成剩下的图\"就会补上。";
const EN_NOTE = "1 image generated; 2 more not generated yet; say \"generate the remaining images\" to add them.";

test("what is added to the reply is in the language the model marked it with, for drafts, patches and rewrites", async () => {
  for (const [message, page, code, reply, note] of [
    ["把标题改成 Smart Factory", "en", "zh-CN", "改好了", ZH_NOTE], ["Change the title to 智能工厂", "zh-CN", "en", "Changed", EN_NOTE],
    ["标题短一点", "zh-CN", "zh-CN", "改好了", ZH_NOTE], ["Shorten the title", "en", "en", "Changed", EN_NOTE],
  ] as const) for (const uiLang of ["zh", "en"] as const) {
    const doc = DOC.replace("<html>", `<html lang="${page}">`);
    const streamed: Part[] = [`${doc}\n<reply-lang>${code}</reply-lang>\n<reply>${reply}</reply>`, end()];
    for (const o of [
      { draft: streamed },
      { current: doc, edit: { mode: "patch", edits: [{ find: "color:red", replace: "color:blue" }], reply, replyLang: code, usage: null } },
      { current: doc, edit: { mode: "rewrite", reply: "", usage: null }, rewrite: streamed },
    ] satisfies Parameters<typeof turn>[0][]) {
      const t = turn({ ...o, message, uiLang });
      assert.equal((await t.outcome).status, "saved");
      assert.equal(t.saved[0].reply, `${reply}\n\n${note}`);
    }
  }
});

test("places that will never get a drawn picture are not promised one", async () => {
  for (const [uiLang, over, said] of [["zh", 3, /还有 3 处没有图，可以上传你自己的图片放进去/], ["en", 1, /1 place is still empty, and you can upload your own pictures for it/], ["en", 2, /2 places are still empty/]] as const) {
    const t = turn({ draft: [DOC, end()], uiLang, over });
    await t.outcome;
    assert.match(t.saved[0].reply!, said);
    assert.match(t.saved[0].reply!, /\n\n(这个网页|This page)/);
    if (uiLang === "en") {
      assert.doesNotMatch(t.saved[0].reply!, /can draw/i);
      assert.match(t.saved[0].reply!, /AI-generated image/i);
    }
  }
});

test("a reply without a usable mark, or no reply at all, gets the interface language and not the message's", async () => {
  for (const tail of ["", "<reply-lang></reply-lang>", "<reply-lang>Chinese</reply-lang>"]) {
    const zh = turn({ draft: [`${DOC}${tail}`, end()], message: "Write a page", uiLang: "zh" });
    await zh.outcome;
    assert.equal(zh.saved[0].reply, `页面已更新。\n\n${ZH_NOTE}`);
    const en = turn({ draft: [`${DOC}${tail}`, end()], message: "写一页", uiLang: "en" });
    await en.outcome;
    assert.equal(en.saved[0].reply, `The page is updated.\n\n${EN_NOTE}`);
  }
});

test("a picture that came without its cost is in the server log once, with the page; one that said it is not", async () => {
  const log = mock.method(console, "error", () => {});
  process.env.BILLING_ENABLED = "1";
  try {
    const paid = { input_tokens: 1, output_tokens: 1, cost_micros: 40_000 };
    const said = (usage: typeof paid | null) => [DOC, { stop: "complete" as const, usage }];
    assert.equal((await turn({ draft: said(paid), used: [paid, null] }).outcome).status, "saved");
    const lines = log.mock.calls.map((c) => c.arguments.join(" "));
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0], /AI call without a cost .*"deck":"deck-1".*"code":"no-usage"/);
    assert.doesNotMatch(lines[0], /标题|Q3/);
  } finally { delete process.env.BILLING_ENABLED; log.mock.restore(); }
});

test("an answer-only edit replies without rewriting, drawing images, or creating a new version", async () => {
  const t = turn({
    current: GEN_PAGE,
    message: "有多少题？",
    edit: { mode: "answer", reply: "目前有 3 道题。", replyLang: "zh-CN", usage: null },
  });
  assert.deepEqual(await t.outcome, { status: "replied", reply: "目前有 3 道题。" });
  assert.deepEqual(t.calls, ["edit"]);
  assert.equal(t.saved.length, 0);
  assert.equal(t.imageCalls.length, 0);
  assert.deepEqual(t.replied, [{ deckId: "deck-1", slideIndex: null, reply: "目前有 3 道题。" }]);
  assert.deepEqual(t.events.map((e) => e.type), ["saving", "reply"]);
  assert.equal(t.logs.length, 1);
  assert.equal(t.logs[0].input.mode, "answer");
  assert.deepEqual(t.released, ["deck-1"]);
});

test("an answer-only edit with an empty reply fails without rewriting or saving", async () => {
  const t = turn({
    current: DOC,
    message: "有多少题？",
    edit: { mode: "answer", reply: "   ", replyLang: "zh-CN", usage: null },
  });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.incomplete") });
  assert.deepEqual(t.calls, ["edit"]);
  assert.equal(t.saved.length, 0);
  assert.equal(t.replied.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
});

test("an answer-only edit stopped before saving its reply returns aborted and saves nothing", async () => {
  const { TurnAborted } = await import("./lock");
  const t = turn({
    current: DOC,
    message: "有多少题？",
    edit: { mode: "answer", reply: "目前有 3 道题。", replyLang: "zh-CN", usage: null },
    beforeSave: () => { throw new TurnAborted(); },
  });
  assert.deepEqual(await t.outcome, { status: "aborted" });
  assert.equal(t.saved.length, 0);
  assert.equal(t.replied.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
});

test("runPageTurn forwards recent conversation history to edit and rewrite", async () => {
  const seenEdit: unknown[] = [];
  const seenRewrite: unknown[] = [];
  const history = [
    { role: "user" as const, content: "标题是不是有点小" },
    { role: "assistant" as const, content: "当前标题是 40px，需要我帮你改大吗？" },
  ];
  const io: PageTurnIo = {
    draft: async function* () { throw new Error("unexpected draft"); },
    edit: async (a) => {
      seenEdit.push(a.history);
      return { mode: "rewrite", reply: "", usage: null };
    },
    rewrite: async function* (a) {
      seenRewrite.push(a.history);
      yield DOC;
      yield end();
    },
    resolveImages: async (r) => ({ html: r.html, generated: 0, uploaded: 0, leftover: 0, over: 0, failed: 0, used: [] }),
    save: async () => ({ versionId: "v-new", version: 2 }),
    reply: async () => {},
    acquire: async () => true,
    release: async () => {},
    log: async () => {},
    cards: async () => [],
    current: async () => ({ versionId: "v-base", html: DOC }),
    whyNotStart: async () => null,
    charge: async () => null,
    holder: async () => "王小明",
    clock: fakeClock(),
  };
  const outcome = await runPageTurn({
    deck, userId: "u-1", message: "好", turnId: "m-2",
    replyContext: { earlier: ["标题是不是有点小"], uiLang: "zh" },
    history,
    author: { kind: "company", name: "Acme" },
    attachments: [], read: { files: 0, read: 0 },
    signal: new AbortController().signal, onEvent: () => {},
  }, io);
  assert.equal(outcome.status, "saved");
  assert.deepEqual(seenEdit, [history]);
  assert.deepEqual(seenRewrite, [history]);
});
