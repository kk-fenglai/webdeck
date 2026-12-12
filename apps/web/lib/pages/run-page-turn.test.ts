import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import type { StreamEnd } from "../ai/client";
import type { decks } from "../db/schema";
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

function turn(o: {
  current?: string | null; draft?: Stream; rewrite?: Part[]; edit?: EditAnswer | Error;
  acquire?: (n: number, renew: boolean) => boolean; lock?: ReturnType<typeof fakeLock>;
  signal?: AbortSignal; beforeSave?: () => void;
} = {}) {
  const calls: string[] = [];
  const events: PageEvent[] = [];
  const saved: { html: string; note: string; base: string | null; reply: string | undefined }[] = [];
  const released: string[] = [];
  const logs: Parameters<PageTurnIo["log"]>[0][] = [];
  const imageCalls: { html: string; files: ReadonlySet<string> }[] = [];
  let acquires = 0;
  const stream = (name: string, parts: Stream | undefined) => async function* (a: { signal: AbortSignal }) {
    calls.push(name);
    assert.ok(parts, `${name} was not expected`);
    yield* typeof parts === "function" ? parts(a.signal) : parts;
  };
  const io: PageTurnIo = {
    draft: stream("draft", o.draft),
    rewrite: stream("rewrite", o.rewrite),
    edit: async () => {
      calls.push("edit");
      assert.ok(o.edit, "edit was not expected");
      if (o.edit instanceof Error) throw o.edit;
      return o.edit;
    },
    resolveImages: async (r) => {
      imageCalls.push({ html: r.html, files: r.files });
      return { html: r.html, generated: 1, uploaded: 0, leftover: 2, failed: 0 };
    },
    save: async (_deck, html, _userId, note, base, reply) => {
      o.beforeSave?.();
      saved.push({ html, note, base, reply });
      return { versionId: "v-new", version: 2 };
    },
    acquire: async (deckId, userId, a) => (o.lock ? o.lock.acquire(deckId, userId, a) : o.acquire ? o.acquire(++acquires, a.renew) : true),
    release: async (deckId, userId) => { released.push(deckId); await o.lock?.release(deckId, userId); },
    log: async (row) => { logs.push(row); },
    current: async () => (o.current == null ? null : { versionId: "v-base", html: o.current }),
    holder: async () => "王小明",
  };
  const outcome = runPageTurn({
    deck, userId: "user-1", message: "标题大一点，换成蓝色",
    attachments: [{ id: "f-1", name: "logo.png", text: "a logo", isImage: true }],
    signal: o.signal ?? new AbortController().signal, onEvent: (e) => events.push(e),
  }, io);
  return { outcome, calls, events, saved, released, logs, imageCalls };
}

test("the first turn drafts the whole page, fills images and saves it", async () => {
  const t = turn({ draft: [DOC.slice(0, 30), DOC.slice(30) + "\n<reply>写好了</reply>", end()] });
  const out = await t.outcome;
  assert.deepEqual(out, { status: "saved", versionId: "v-new" });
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
  assert.equal(t.logs.length, 1);
  assert.equal(t.logs[0].kind, "page");
  assert.deepEqual(t.released, ["deck-1"]);
});

test("an edit with valid replacements saves the patched page without a rewrite", async () => {
  const t = turn({ current: DOC, edit: { mode: "patch", edits: [{ find: "color:red", replace: "color:blue" }], reply: "改成蓝色了", usage: null } });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls, ["edit"]);
  assert.equal(t.saved[0].html, DOC.replace("color:red", "color:blue"));
  assert.equal(t.saved[0].base, "v-base", "the save is checked against the version the turn read");
  assert.ok(t.saved[0].reply?.startsWith("改成蓝色了"));
});

test("an edit whose text is not unique falls back to exactly one rewrite", async () => {
  const doubled = DOC.replace("<h1", "<p>Q3</p><h1");
  const rewritten = DOC.replace("color:red", "color:navy");
  const t = turn({ current: doubled, edit: { mode: "patch", edits: [{ find: "Q3<", replace: "Q4<" }], reply: "", usage: null }, rewrite: [rewritten, end()] });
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
  const t = turn({ current: DOC, edit: { mode: "rewrite", reply: "", usage: null }, rewrite: ["<!DOCTYPE html><html><body><h1>cut", end("truncated")] });
  assert.deepEqual(await t.outcome, { status: "failed", message: "AI 没有写出完整的页面，请再试一次" });
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.released, ["deck-1"]);
});

test("a lock held by someone else fails without calling the model", async () => {
  const t = turn({ acquire: () => false, draft: [DOC, end()] });
  assert.deepEqual(await t.outcome, { status: "failed", message: "王小明 正在让 AI 修改，请稍等" });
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
  assert.deepEqual(await t.outcome, { status: "failed", message: "王小明 正在让 AI 修改，请稍等" });
  assert.equal(t.saved.length, 0);
});

test("the lock is released after a model error", async () => {
  const t = turn({ current: DOC, edit: new Error("模型挂了") });
  assert.deepEqual(await t.outcome, { status: "failed", message: "模型挂了" });
  assert.deepEqual(t.released, ["deck-1"]);
  assert.equal(t.logs[0].status, "failed");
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
  assert.deepEqual(await second.outcome, { status: "failed", message: "王小明 正在让 AI 修改，请稍等" });
  assert.deepEqual(second.calls, []);
  assert.deepEqual(second.released, [], "a turn that never held the lock does not release it");
  finish();
  assert.equal((await first.outcome).status, "saved");
  assert.equal(first.saved.length + second.saved.length, 1);
});

test("a page that got a new version meanwhile saves nothing", async () => {
  const t = turn({
    current: DOC, edit: { mode: "patch", edits: [{ find: "color:red", replace: "color:blue" }], reply: "", usage: null },
    beforeSave: () => { throw new Error("页面在这期间有了新版本，请再试一次"); },
  });
  assert.deepEqual(await t.outcome, { status: "failed", message: "没有保存：页面在这期间有了新版本，请再试一次" });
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
  assert.deepEqual(t.logs.map((l) => [l.status, l.error]), [["failed", "aborted"]]);
});
