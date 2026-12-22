import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { reportMessages, type ReportStreamOpts, type StreamEnd } from "../ai/slides";
import type { decks, orgs } from "../db/schema";
import { msg } from "../i18n/errors";
import type { KnowledgeCard } from "../knowledge/cards";
import { turnClock, type TurnClock } from "../ai/turn-time";
import { runTurn, type TurnEvent, type TurnIo } from "./run-turn";

type Part = string | StreamEnd | Error;
type Saved = Parameters<TurnIo["save"]>[0];
type Logged = Parameters<TurnIo["log"]>[0];

const end = (stop: StreamEnd["stop"] = "complete"): StreamEnd => ({ stop, usage: { input_tokens: 100, output_tokens: 50 } });
const data = (values: { key: string; value: number }[]) => `<data>${JSON.stringify({ values: values.map((v) => ({ ...v, label: v.key, source: null })), charts: [] })}</data>`;
const slide = (md: string) => `<slide>\n${md}\n</slide>`;

/** A turn whose model calls play the given scripts in order; a call beyond the scripts fails the test. */
function turn(scripts: (Part[] | ((call: NonNullable<ReportStreamOpts["call"]>) => AsyncGenerator<string | StreamEnd>))[], o: { clock?: TurnClock; markdown?: string; slides?: string[]; data?: Parameters<typeof runTurn>[0]["data"]; resume?: boolean; slideIndex?: number; signal?: AbortSignal; afterCall?: (n: number) => void; mayAsk?: boolean; message?: string; stored?: Parameters<typeof runTurn>[0]["stored"]; cards?: Record<string, KnowledgeCard[]>; uiLang?: "zh" | "en"; org?: Pick<typeof orgs.$inferSelect, "name" | "brand" | "settings"> } = {}) {
  const calls: ReportStreamOpts[] = [];
  const events: TurnEvent[] = [];
  const saved: Saved[] = [];
  const replies: string[] = [];
  const logs: Logged[] = [];
  const io: TurnIo = {
    clock: o.clock ?? turnClock,
    stream: async function* (opts) {
      calls.push(opts);
      const n = calls.length;
      try {
        assert.ok(scripts[n - 1], `model call ${n} was not expected`);
        const script = scripts[n - 1];
        if (typeof script === "function") { yield* script(opts.call!); return; }
        for (const part of script) {
          if (part instanceof Error) throw part;
          yield part;
        }
      } finally {
        o.afterCall?.(n);
      }
    },
    save: async (t) => { saved.push(t); return { versionId: "v1", markdown: t.slides.join("\n\n---\n\n"), data: { values: {}, charts: {} }, notices: [] }; },
    reply: async (r) => { replies.push(r.reply); },
    log: async (row) => { logs.push(row); },
    cards: async (orgId) => o.cards?.[orgId] ?? [],
  };
  const outcome = runTurn({
    deck: { id: "deck-1", theme: "default", lang: "zh-CN", title: "季度汇报", markdown: o.markdown ?? "# 旧的一页" } as typeof decks.$inferSelect,
    org: { id: "org-1", ...(o.org ?? { name: "小王家具厂", brand: {}, settings: {} }) } as typeof orgs.$inferSelect, userId: "user-1",
    message: o.message ?? "写第三季度汇报", slideIndex: o.slideIndex ?? null, uiLang: o.uiLang ?? "en", slides: o.slides ?? ["# 一", "## 二", "## 三"], page: true,
    stored: o.stored ?? [], data: o.data ?? { values: {}, charts: {} }, sources: [], mayAsk: o.mayAsk ?? true, resume: o.resume, signal: o.signal, onEvent: (ev) => events.push(ev),
  }, io);
  const slides = () => events.flatMap((ev) => (ev.type === "slide" ? [[ev.index, ev.markdown]] : []));
  return { outcome, calls, events, saved, replies, logs, slides };
}

test("a page cut off after two slides is finished by a call that writes only the rest", async () => {
  const t = turn([
    [data([{ key: "a", value: 1 }]), slide("# 封面"), slide("## 收入 {{v:a}}"), "<slide>\n## 写到一半", end("truncated")],
    [data([{ key: "a", value: 2 }, { key: "b", value: 3 }]) + slide("## 风险 {{v:b}}"), "<reply>共三页</reply>", end()],
  ]);
  assert.equal((await t.outcome).status, "saved");
  assert.equal(t.calls.length, 2);
  assert.deepEqual(t.slides(), [[0, "# 封面"], [1, "## 收入 {{v:a}}"], [2, "## 风险 {{v:b}}"]]);
  assert.deepEqual(t.saved[0].slides, ["# 封面", "## 收入 {{v:a}}", "## 风险 {{v:b}}"]);
  assert.equal(t.saved[0].reply, "共三页");
  // every call's values reach the save in arrival order, where the last one for a key wins
  assert.deepEqual(t.saved[0].values.map((v) => [v.key, v.value]), [["a", 1], ["a", 2], ["b", 3]]);

  const sent = reportMessages(t.calls[1]);
  assert.deepEqual(sent.map((m) => m.role), ["user", "assistant", "user"]);
  assert.equal(sent[0].content, reportMessages(t.calls[0])[0].content);
  assert.equal(sent[1].content.match(/<slide>/g)?.length, 2);
  assert.match(sent[1].content, /"key":"a"/);
  assert.doesNotMatch(sent[1].content, /写到一半/);
  assert.match(sent[2].content, /output length limit/);
  assert.match(sent[2].content, /2 slides, the last one beginning "## 收入 \{\{v:a\}\}"/);

  assert.deepEqual(t.logs.map((l) => [l.status, l.input.repair, l.input.attempt]), [["failed", undefined, undefined], ["ok", "continue", 2]]);
  assert.deepEqual(t.logs.map((l) => l.usage?.output_tokens), [50, 50]);
});

test("invalid <data> with nothing kept is asked for again once, with the parser's reason", async () => {
  const t = turn([
    ["<data>{\"values\": [oops}</data>", slide("# 不该出现"), end()],
    [data([{ key: "a", value: 1 }]), slide("# 封面"), "<reply>好了</reply>", end()],
  ]);
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.slides(), [[0, "# 封面"]]);
  assert.deepEqual(t.saved[0].slides, ["# 封面"]);
  const repair = t.calls[1].repair;
  assert.ok(repair?.kind === "retry" && repair.cause.kind === "rejected");
  const sent = reportMessages(t.calls[1]);
  assert.deepEqual(sent.map((m) => m.role), ["user"]);
  assert.ok(repair.cause.detail && sent[0].content.includes(repair.cause.detail));
  assert.deepEqual(t.logs[0].error, msg("ai.badData"));
  assert.equal(t.logs[1].input.repair, "retry");
});

test("after two repairs the turn fails with the last call's own reason and saves nothing", async () => {
  const t = turn([
    [slide("# 一"), "<slide>\n半", end("truncated")],
    [slide("## 二"), "<slide>\n半", end("truncated")],
    [slide("## 三"), "<slide>\n没有写完", end()],
  ]);
  const outcome = await t.outcome;
  assert.ok(outcome.status === "failed");
  assert.deepEqual(outcome.message, msg("ai.cutOff"));
  assert.equal(t.calls.length, 3);
  assert.equal(t.saved.length, 0);
  assert.deepEqual(t.slides(), [[0, "# 一"], [1, "## 二"], [2, "## 三"]]);
  assert.deepEqual(t.logs.at(-1)?.error, outcome.message);
  assert.deepEqual(t.logs.map((l) => l.status), ["failed", "failed", "failed"]);
  assert.notDeepEqual(t.logs[0].error, outcome.message);
});

test("a one-slide change that is cut off is asked for again, and its slide is shown once at its own place", async () => {
  const t = turn([
    ["<slide>\n## 改到一半", end("truncated")],
    [slide("## 改好的第三页"), "<reply>改了第三页</reply>", end()],
  ], { slideIndex: 2 });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.slides(), [[2, "## 改好的第三页"]]);
  assert.equal(t.calls[1].repair?.kind, "retry");
  assert.match(reportMessages(t.calls[1])[0].content, /Change only slide 3[\s\S]*output length limit/);
});

test("a turn that keeps nothing starts over only once", async () => {
  const t = turn([["<slide>\n半", end("truncated")], ["<slide>\n半", end("truncated")]]);
  const outcome = await t.outcome;
  assert.ok(outcome.status === "failed");
  assert.deepEqual(outcome.message, msg("ai.truncated"));
  assert.equal(t.calls.length, 2);
  assert.deepEqual(t.logs.at(-1)?.error, outcome.message);
});

test("an abort between two calls stops the turn: no further call, nothing saved", async () => {
  const ctrl = new AbortController();
  const t = turn([[slide("# 一"), "<slide>\n半", end("truncated")]], { signal: ctrl.signal, afterCall: () => ctrl.abort() });
  assert.deepEqual(await t.outcome, { status: "aborted" });
  assert.equal(t.calls.length, 1);
  assert.equal(t.saved.length, 0);
});

test("an abort during a call stops the turn", async () => {
  const ctrl = new AbortController();
  const t = turn([[slide("# 一"), slide("## 二"), "<reply>完</reply>", end()]], { signal: ctrl.signal });
  t.events.push = (ev) => { ctrl.abort(); return Array.prototype.push.call(t.events, ev); };
  assert.deepEqual(await t.outcome, { status: "aborted" });
  assert.deepEqual(t.slides(), [[0, "# 一"]]);
  assert.equal(t.saved.length, 0);
});

test("an API error or a refusal is not repaired", async () => {
  const failed = turn([[slide("# 一"), new OpenAI.APIError(undefined, { message: "connection reset" }, undefined, undefined)]]);
  assert.deepEqual(await failed.outcome, { status: "failed", message: msg("ai.interrupted") });
  assert.equal(failed.calls.length, 1);
  assert.deepEqual(failed.logs[0].error, msg("ai.interrupted"));

  const refused = turn([[end("refused")]]);
  assert.equal((await refused.outcome).status, "failed");
  assert.equal(refused.calls.length, 1);
});

test("output cut off after a whole reply is complete", async () => {
  const t = turn([[slide("# 一"), "<reply>完</reply>", "\n多出来的", end("truncated")]]);
  assert.equal((await t.outcome).status, "saved");
  assert.equal(t.calls.length, 1);
  assert.equal(t.logs[0].status, "ok");
});

test("each part the model starts is reported as it opens, and saving is reported before the save", async () => {
  const t = turn([[
    '<data>{"values":[{"key":"a","label":"a","value":1,"source":null}]', ",\"charts\":[]}</data><slide>\n# 封", "面\n</slide><slide>\n## 收", "入\n</slide><reply>好", "</reply>", end(),
  ]]);
  assert.equal((await t.outcome).status, "saved");
  const steps = t.events.flatMap((ev) => (ev.type === "writing" ? [ev.part === "slide" ? `slide ${ev.index}` : ev.part] : ev.type === "saving" ? ["saving"] : []));
  assert.deepEqual(steps, ["data", "slide 0", "slide 1", "reply", "saving"]);
});

test("a one-slide change reports the slide it is writing at its own place", async () => {
  const t = turn([[ "<slide>\n## 二", "改\n</slide><reply>改好了</reply>", end()]], { slideIndex: 1 });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.events.filter((ev) => ev.type === "writing").map((ev) => ev.type === "writing" && ev.part === "slide" && ev.index), [1]);
});

test("an answer without a page is kept as a reply: no version, no error", async () => {
  const t = turn([["<reply>想做什么？</reply>", end()]]);
  assert.deepEqual(await t.outcome, { status: "replied", reply: "想做什么？" });
  assert.deepEqual(t.replies, ["想做什么？"]);
  assert.equal(t.saved.length, 0);
});

test("with nobody to answer, a question fails the turn and is its logged reason", async () => {
  const t = turn([["<reply>想做什么？</reply>", end()]], { mayAsk: false });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.asked", { reply: "想做什么？" }) });
  assert.deepEqual(t.logs.at(-1)?.error, msg("ai.asked", { reply: "想做什么？" }));
  assert.deepEqual([t.replies.length, t.saved.length], [0, 0]);
});

test("an answer that changes numbers but writes no page goes to the save, which refuses it", async () => {
  const t = turn([[data([{ key: "a", value: 1 }]), "<reply>改好了</reply>", end()]]);
  await t.outcome;
  assert.deepEqual([t.replies.length, t.saved.length], [0, 1]);
});

test("a change to a page keeps the page's language and the author's company is a known fact", async () => {
  const t = turn([[slide("# 一"), "<reply>完</reply>", end()]]);
  await t.outcome;
  const sent = (markdown: string) => reportMessages({ ...t.calls[0], instruction: "add a cover", markdown })[0].content;
  assert.match(sent("# 旧的一页"), /^Page language: the language the current page is written in/);
  assert.match(sent(""), /^Page language: the language the instruction at the end is written in/);
  assert.match(sent(""), /小王家具厂/);
});
test("a report starts in the language it was created in and then keeps the one it is written in, whatever was recorded for it", async () => {
  const t = turn([[slide("# 一"), "<reply>完</reply>", end()]]);
  await t.outcome;
  const sent = (markdown: string, lang: string) => reportMessages({ ...t.calls[0], page: false, instruction: "改标题", markdown, lang })[0].content;
  assert.match(sent("", "zh-CN"), /^Report language: zh-CN\n/);
  assert.match(sent("# Trail500 报价", "en"), /^Report language: the language the current report is written in/);
  assert.equal(sent("# Trail500 报价", "en"), sent("# Trail500 报价", "zh-CN"));
});

test("the language the AI names is saved with the deck, whatever its slides hold more of, and is shown to nobody", async () => {
  const chinese = "## 规格\n\n食品级不锈钢内胆，外壳喷塑，白盒包装，外箱五层瓦楞纸";
  const english = "## Specifications\n\nStainless steel for the body, and a lid with a silicone ring for the seal";
  for (const [named, md, lang] of [["en", chinese, "en"], ["zh-CN", english, "zh-CN"], ["zh", english, "zh-CN"], ["en-US", chinese, "en"], ["EN", chinese, "en"], ["English", english, null], ["", english, null], [null, english, null]] as const) {
    const t = turn([[`${named === null ? "" : `<lang>${named}</lang>\n`}${slide(md)}`, "<reply>完</reply>", end()]]);
    assert.equal((await t.outcome).status, "saved", String(named));
    assert.equal(t.saved[0].lang, lang, String(named));
    assert.deepEqual([t.saved[0].slides, t.saved[0].reply], [[md], "完"]);
    assert.ok(!JSON.stringify(t.events).includes("lang"), String(named));
  }
});

test("a language named before the cut is kept, and shown to the call that finishes the page", async () => {
  const t = turn([["<lang>de</lang>", slide("# Angebot"), end("truncated")], [slide("## Preis"), "<reply>fertig</reply>", end()]]);
  await t.outcome;
  assert.equal(t.saved[0].lang, "de");
  assert.match(reportMessages(t.calls[1])[1].content, /^<lang>de<\/lang>\n/);
});

test("a personal space's name does not reach the AI as a company", async () => {
  const sent = async (name: string) => {
    const t = turn([[slide("# 一"), "<reply>完</reply>", end()]], { org: { name, brand: {}, settings: { personalOf: "user-1" } } });
    await t.outcome;
    return reportMessages(t.calls[0])[0].content;
  };
  const named = await sent("林薇");
  assert.match(named, /林薇/);
  assert.doesNotMatch(named, /company: 林薇/);
  assert.match(named, /without a company/);
  assert.doesNotMatch(await sent("WebDeck 用户"), /WebDeck 用户/);
  assert.doesNotMatch(await sent("WebDeck user"), /WebDeck user/);
});

const card = (id: string, model: string): KnowledgeCard => ({
  id, model, name: "封边机", category: null, description: null, specs: {}, priceRange: null, moq: { value: "5 台" }, certs: null, leadTime: null, packing: null,
});

test("every call of a turn gets the company's own cards that the instruction is about", async () => {
  const t = turn([
    [slide("# 封面"), "<slide>\n半", end("truncated")],
    [slide("## 二"), "<reply>好了</reply>", end()],
  ], { message: "写 K-200 的报价", cards: { "org-1": [card("mine", "K-200"), card("unasked", "Z-9")], "org-2": [card("theirs", "K-200")] } });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls.map((c) => c.knowledge.cards.map((k) => k.id)), [["mine"], ["mine"]]);
  const sent = reportMessages(t.calls[0])[0].content;
  assert.match(sent, /"id":"mine"/);
  assert.match(sent, /"moq":"5 台"/);
});

test("a turn without matching cards sends no card section", async () => {
  const t = turn([[slide("# 封面"), "<reply>好了</reply>", end()]], { cards: { "org-1": [card("a", "K-200")] } });
  await t.outcome;
  assert.doesNotMatch(reportMessages(t.calls[0])[0].content, /product cards/i);
});

test("the model gets every earlier user message for the reply's language, also one whose turn failed", async () => {
  const t = turn([[slide("# 一"), "<reply>好了</reply>", end()]], {
    message: "OK", stored: [{ role: "user", content: "写一份英文方案" }, { role: "assistant", content: "Done." }, { role: "user", content: "标题短一点" }],
  });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.calls[0].reply, { earlier: ["写一份英文方案", "标题短一点"], uiLang: "en" });
});

test("the notices are saved in the language the model marked its reply with, whatever the page and the interface are in", async () => {
  for (const [page, reply, notices] of [["en", "zh-CN", "zh"], ["zh-CN", "en", "en"], ["zh-CN", "zh-CN", "zh"], ["en", "en", "en"], ["en", "de", "en"]] as const) {
    for (const uiLang of ["zh", "en"] as const) {
      const t = turn([[`<lang>${page}</lang>${slide("# 1")}<reply-lang>${reply}</reply-lang>\n<reply>ok</reply>`, end()]], { uiLang });
      assert.equal((await t.outcome).status, "saved");
      assert.deepEqual([t.saved[0].noticeLang, t.saved[0].lang, t.saved[0].reply], [notices, page, "ok"]);
      assert.ok(!JSON.stringify(t.events).includes("replyLang"));
    }
  }
});

test("a reply without a usable language mark gets its notices in the interface language", async () => {
  for (const mark of ["", "<reply-lang></reply-lang>", "<reply-lang>Chinese</reply-lang>", "<reply-lang>zh-CN\n"]) for (const uiLang of ["zh", "en"] as const) {
    const t = turn([[`<lang>en</lang>${slide("# 1")}${mark}<reply>ok</reply>`, end()]], { uiLang });
    assert.equal((await t.outcome).status, "saved");
    assert.deepEqual([t.saved[0].noticeLang, t.saved[0].reply], [uiLang, "ok"], mark);
  }
});

test("a draft finished by a second call keeps the reply's language from whichever call named it", async () => {
  const mark = "<reply-lang>zh-CN</reply-lang>";
  for (const [first, second] of [["", mark], [mark, ""]]) {
    const t = turn([[`<lang>en</lang>${slide("# 1")}${first}`, first ? "<reply>写到" : "<slide>\n半", end("truncated")], [`${second}<reply>好了</reply>`, end()]]);
    assert.equal((await t.outcome).status, "saved");
    assert.deepEqual([t.saved[0].noticeLang, t.saved[0].lang, t.saved[0].reply], ["zh", "en", "好了"]);
  }
});

test("a second <lang>, written where the reply's belongs, does not change the page's language", async () => {
  const t = turn([[`<lang>en</lang>${slide("# 1")}<lang>zh-CN</lang><reply>好了</reply>`, end()]]);
  await t.outcome;
  assert.equal(t.saved[0].lang, "en");
});

test("a turn the model wrote no reply for says so in the language of its notices", async () => {
  for (const [uiLang, text] of [["zh", "已完成。"], ["en", "Done."]] as const) {
    const t = turn([[slide("# 1"), end()]], { uiLang });
    assert.equal((await t.outcome).status, "saved");
    assert.equal(t.saved[0].reply, text);
    assert.deepEqual(t.events.filter((ev) => ev.type === "reply"), [{ type: "reply", text }]);
  }
});

/** A turn clock that stands still and whose deadline fires when the test says so. */
function fakeClock() {
  const over = new AbortController();
  const c = { t: 0, now: () => c.t, deadline: () => over.signal, expire: () => over.abort() };
  return c;
}
const THREE = [slide("# 封面"), slide("## 收入 {{v:a}}"), slide("## 风险")];
const TITLES = ["# 封面", "## 收入 {{v:a}}", "## 风险"];
const errorsOf = (t: ReturnType<typeof turn>) => t.logs.map((l) => (l.error as { code?: string } | undefined)?.code ?? null);

test("a new page whose time runs out keeps its finished slides, says how many there are, and records why", async () => {
  for (const [uiLang, says] of [["zh", /前 3 页已经写好.*点「继续写」/], ["en", /first 3 slides.*Keep writing/i]] as const) {
    const clock = fakeClock();
    const t = turn([async function* () { yield data([{ key: "a", value: 1 }]) + THREE.join(""); yield "<slide>\n## 写到一半"; clock.expire(); yield "GHOST"; }], { clock, markdown: "", slides: [], uiLang });
    const out = await t.outcome;
    assert.ok(out.status === "saved" && out.partial);
    assert.deepEqual(t.saved.map((s) => s.slides), [TITLES]);
    assert.match(t.saved[0].reply, says);
    assert.equal(t.calls.length, 1);
    assert.deepEqual(errorsOf(t), ["ai.timeout", "ai.partial"]);
    assert.deepEqual([t.logs[1].input.stage, t.logs[1].input.slides, t.logs[1].status], ["partial", 3, "failed"]);
    assert.ok(t.logs[0].input.chars, "how far it got");
    assert.doesNotMatch(JSON.stringify([t.saved, t.events]), /GHOST|一半/);
  }
});

test("nothing is saved at the end of the time when no slide is finished, or when the page had content", async () => {
  const cut = (text: string, clock: ReturnType<typeof fakeClock>) => async function* () { yield text; clock.expire(); yield ""; };
  const none = fakeClock();
  const empty = turn([cut("<slide>\n# 一半", none)], { clock: none, markdown: "", slides: [] });
  const old = fakeClock();
  const whole = turn([cut(THREE.join(""), old)], { clock: old });
  const one = fakeClock();
  const single = turn([cut(slide("## 改好的"), one)], { clock: one, slideIndex: 1 });
  for (const t of [empty, whole, single]) {
    assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.timeout") });
    assert.deepEqual([t.saved.length, errorsOf(t)], [0, ["ai.timeout"]]);
  }
});

test("a turn whose reply arrived before the end of the time is whole", async () => {
  const clock = fakeClock();
  const t = turn([async function* () { yield THREE.join("") + "<reply>写好了</reply>"; clock.expire(); yield ""; }], { clock, markdown: "", slides: [] });
  const out = await t.outcome;
  assert.ok(out.status === "saved" && !out.partial);
  assert.deepEqual(errorsOf(t), [null]);
});

test("a model silent from the start gets the same request once more; silent again, the turn fails", async () => {
  const good = turn([[end("stalled")], [THREE.join(""), "<reply>好</reply>", end()]], { markdown: "", slides: [] });
  assert.equal((await good.outcome).status, "saved");
  assert.deepEqual(reportMessages(good.calls[1]), reportMessages(good.calls[0]));
  assert.deepEqual(good.events.filter((e) => e.type === "pause"), [{ type: "pause", pause: "asked-again" }]);
  assert.deepEqual([good.saved.length, good.slides().length], [1, 3]);

  const bad = turn([[end("stalled")], [end("stalled")]], { markdown: "", slides: [] });
  assert.deepEqual(await bad.outcome, { status: "failed", message: msg("ai.stalled") });
  assert.deepEqual([bad.saved.length, bad.calls.length], [0, 2]);
});

test("a model that stops after two slides is asked only for the rest, and no slide comes twice", async () => {
  const t = turn([[THREE[0], THREE[1], "<slide>\n## 一半", end("stalled")], [THREE[2], "<reply>好</reply>", end()]], { markdown: "", slides: [] });
  assert.equal((await t.outcome).status, "saved");
  assert.equal(t.calls[1].repair?.kind, "continue");
  assert.deepEqual(t.slides(), TITLES.map((s, i) => [i, s]));
  assert.deepEqual(t.saved.map((s) => s.slides), [TITLES]);
});

test("a second silence after some slides keeps them on a new page, and an existing page as it was", async () => {
  const scripts = () => [[THREE[0], end("stalled")], [THREE[1], end("stalled")]];
  const t = turn(scripts(), { markdown: "", slides: [] });
  const out = await t.outcome;
  assert.ok(out.status === "saved" && out.partial);
  assert.deepEqual(t.saved[0].slides, TITLES.slice(0, 2));
  const old = turn(scripts());
  assert.deepEqual(await old.outcome, { status: "failed", message: msg("ai.stalled") });
  assert.equal(old.saved.length, 0);
});

test("a silence with too little time left is not followed by another request", async () => {
  const clock = fakeClock();
  const t = turn([async function* () { clock.t = 200_000; yield end("stalled"); }], { clock, markdown: "", slides: [] });
  assert.deepEqual(await t.outcome, { status: "failed", message: msg("ai.stalled") });
  assert.equal(t.calls.length, 1);
});

test("going on with a part-written page asks only for the rest and saves its slides and numbers unchanged before it", async () => {
  const a = { key: "a", label: "收入", value: 7, source: null } as never;
  const t = turn([[slide("## 展望"), "<reply>都写完了</reply>", end()]], { resume: true, markdown: TITLES.join("\n\n---\n\n"), slides: TITLES, data: { values: { a }, charts: {} } });
  const out = await t.outcome;
  assert.ok(out.status === "saved" && !out.partial);
  assert.deepEqual(t.saved[0].slides, [...TITLES, "## 展望"]);
  assert.deepEqual(t.saved[0].values, [], "a number that is there already is not sent as a new one");
  assert.deepEqual(t.slides(), [[3, "## 展望"]]);
  const sent = reportMessages(t.calls[0]);
  assert.deepEqual(sent.map((m) => m.role), ["user", "assistant", "user"]);
  for (const s of TITLES) assert.ok(sent[1].content.includes(s));
  assert.equal(t.logs[0].input.resume, true);
});

test("going on that gets nowhere saves nothing; one that adds a slide keeps it", async () => {
  const o = { resume: true, markdown: "# 封面", slides: ["# 封面"] };
  const stuck = turn([[end("stalled")], [end("stalled")]], o);
  assert.equal((await stuck.outcome).status, "failed");
  assert.equal(stuck.saved.length, 0);
  const more = turn([[THREE[1], end("stalled")], [end("stalled")]], o);
  const out = await more.outcome;
  assert.ok(out.status === "saved" && out.partial);
  assert.deepEqual(more.saved[0].slides, TITLES.slice(0, 2));
});
