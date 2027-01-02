import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { PAGE_SYSTEM, REPORT_SYSTEM, reportMessages, reportUserMessage, streamReport, type ReportStreamOpts, type StreamEnd } from "../ai/slides";
import type { decks, orgs } from "../db/schema";
import { msg } from "../i18n/errors";
import type { KnowledgeCard } from "../knowledge/cards";
import { runTurn, type TurnEvent, type TurnIo } from "./run-turn";

type Part = string | StreamEnd | Error;
type Saved = Parameters<TurnIo["save"]>[0];
type Logged = Parameters<TurnIo["log"]>[0];

const end = (stop: StreamEnd["stop"] = "complete"): StreamEnd => ({ stop, usage: { input_tokens: 100, output_tokens: 50 } });
const data = (values: { key: string; value: number }[]) => `<data>${JSON.stringify({ values: values.map((v) => ({ ...v, label: v.key, source: null })), charts: [] })}</data>`;
const slide = (md: string) => `<slide>\n${md}\n</slide>`;

/** A turn whose model calls play the given scripts in order; a call beyond the scripts fails the test. */
function turn(scripts: Part[][], o: { slideIndex?: number; signal?: AbortSignal; afterCall?: (n: number) => void; mayAsk?: boolean; message?: string; stored?: Parameters<typeof runTurn>[0]["stored"]; cards?: Record<string, KnowledgeCard[]>; uiLang?: "zh" | "en"; org?: Pick<typeof orgs.$inferSelect, "name" | "brand" | "settings"> } = {}) {
  const calls: ReportStreamOpts[] = [];
  const events: TurnEvent[] = [];
  const saved: Saved[] = [];
  const replies: string[] = [];
  const logs: Logged[] = [];
  const io: TurnIo = {
    stream: async function* (opts) {
      calls.push(opts);
      const n = calls.length;
      try {
        assert.ok(scripts[n - 1], `model call ${n} was not expected`);
        for (const part of scripts[n - 1]) {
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
    whyNotStart: async () => null, charge: async () => null,
    cards: async (orgId) => o.cards?.[orgId] ?? [],
  };
  const outcome = runTurn({
    deck: { id: "deck-1", theme: "default", lang: "zh-CN", title: "季度汇报", markdown: "# 旧的一页" } as typeof decks.$inferSelect,
    org: { id: "org-1", ...(o.org ?? { name: "小王家具厂", brand: {}, settings: {} }) } as typeof orgs.$inferSelect, userId: "user-1",
    turnId: "m-1", message: o.message ?? "写第三季度汇报", slideIndex: o.slideIndex ?? null, uiLang: o.uiLang ?? "en", slides: ["# 一", "## 二", "## 三"], page: true,
    stored: o.stored ?? [], data: { values: {}, charts: {} }, sources: [], mayAsk: o.mayAsk ?? true, signal: o.signal ?? new AbortController().signal, onEvent: (ev) => events.push(ev),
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
    ['<slide replace="3">\n## 改到一半', end("truncated")],
    ['<slide replace="3">\n## 改好的第三页\n</slide>', "<reply>改了第三页</reply>", end()],
  ], { slideIndex: 2 });
  assert.equal((await t.outcome).status, "saved");
  assert.deepEqual(t.slides(), [[2, "## 改好的第三页"]]);
  assert.equal(t.calls[1].repair?.kind, "retry");
  assert.match(reportMessages(t.calls[1])[0].content, /currently viewing slide 3[\s\S]*output length limit/);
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
  const t = turn([['<slide replace="2">\n## 二', "改\n</slide><reply>改好了</reply>", end()]], { slideIndex: 1 });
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
  for (const unnamed of ["Allpage 用户", "Allpage user", "WebDeck 用户", "WebDeck user"]) assert.doesNotMatch(await sent(unnamed), /(?:Allpage|WebDeck) (?:用户|user)/);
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
    message: "OK", stored: [{ role: "user", content: "写一份英文方案", attachments: [] }, { role: "assistant", content: "Done.", attachments: [] }, { role: "user", content: "标题短一点", attachments: [] }],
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

test("slides prompts allow answer-only replies for questions and unclear requests, and mixed ask+edit keeps editing", () => {
  for (const prompt of [REPORT_SYSTEM, PAGE_SYSTEM]) {
    assert.match(prompt, /only asking a question/i);
    assert.match(prompt, /unclear/i);
    assert.match(prompt, /both asks a question and|question and.*change/i);
  }
  const base: Omit<ReportStreamOpts, "signal"> = {
    orgId: "o", deckId: "d", userId: "u", theme: "default", lang: "zh-CN", page: true,
    author: { kind: "company", name: "Acme" }, history: [], instruction: "有多少页？",
    reply: { earlier: [], uiLang: "zh" }, markdown: "# 封面\n\n---\n\n## 第二页",
    data: { values: {}, charts: {} }, slideIndex: null, sources: [], knowledge: { cards: [], omitted: 0 },
  };
  assert.match(reportUserMessage(base), /only <reply-lang> and <reply>/i);
  assert.match(reportUserMessage({ ...base, slideIndex: 0 }), /only <reply-lang> and <reply>/i);
});

test("mock slides stream replies without slides for Chinese/English questions and ambiguous messages, and writes slides for edits and mixed requests", async () => {
  const base: ReportStreamOpts = {
    orgId: "o", deckId: "d", userId: "u", theme: "default", lang: "zh-CN", page: true,
    author: { kind: "company", name: "Acme" }, history: [], instruction: "",
    reply: { earlier: [], uiLang: "zh" }, markdown: "# 封面\n\n---\n\n## 第二页",
    data: { values: {}, charts: {} }, slideIndex: null, sources: [], knowledge: { cards: [], omitted: 0 },
    signal: new AbortController().signal,
  };
  const collect = async (instruction: string, uiLang: "zh" | "en", slideIndex: number | null = null) => {
    let out = "";
    for await (const part of streamReport({ ...base, instruction, slideIndex, reply: { earlier: [], uiLang } })) {
      if (typeof part === "string") out += part;
    }
    return out;
  };

  for (const [instruction, uiLang] of [
    ["有多少页", "zh"],
    ["第二页写了什么？", "zh"],
    ["How many slides are there?", "en"],
    ["What is on slide 2?", "en"],
    ["标题是不是太小了", "zh"],
    ["Is the title too small?", "en"],
  ] as const) {
    for (const slideIndex of [null, 0]) {
      const out = await collect(instruction, uiLang, slideIndex);
      assert.doesNotMatch(out, /<slide>/, `should not write slides for: ${instruction} (slideIndex=${slideIndex})`);
      assert.match(out, /<reply>[\s\S]+<\/reply>/, `should include reply for: ${instruction}`);
    }
  }

  for (const [instruction, uiLang] of [
    ["把标题改短一点", "zh"],
    ["Shorten the title", "en"],
    ["有多少页？顺便把标题改短一点", "zh"],
    ["How many slides are there? Also shorten the title", "en"],
  ] as const) {
    const out = await collect(instruction, uiLang);
    assert.match(out, /<slide>/, `should write slides for: ${instruction}`);
  }
});

test("mock slides stream handles short follow-ups after a clarifying question (yes edits, no stays answer-only)", async () => {
  const history = [
    { role: "user" as const, content: "标题是不是太小了" },
    { role: "assistant" as const, content: "目前使用的是默认排版，需要我帮你修改这页幻灯片吗？" },
  ];
  const base: ReportStreamOpts = {
    orgId: "o", deckId: "d", userId: "u", theme: "default", lang: "zh-CN", page: true,
    author: { kind: "company", name: "Acme" }, history, instruction: "",
    reply: { earlier: ["标题是不是太小了"], uiLang: "zh" }, markdown: "# 封面\n\n---\n\n## 第二页",
    data: { values: {}, charts: {} }, slideIndex: null, sources: [], knowledge: { cards: [], omitted: 0 },
    signal: new AbortController().signal,
  };
  const collect = async (instruction: string, uiLang: "zh" | "en") => {
    let out = "";
    for await (const part of streamReport({ ...base, instruction, reply: { earlier: ["标题是不是太小了"], uiLang } })) {
      if (typeof part === "string") out += part;
    }
    return out;
  };
  for (const [instruction, uiLang] of [["好", "zh"], ["改吧", "zh"], ["Yes", "en"]] as const) {
    const out = await collect(instruction, uiLang);
    assert.match(out, /<slide>/, `short confirm should write slides: ${instruction}`);
  }
  for (const [instruction, uiLang] of [["不用了", "zh"], ["先不改", "zh"], ["No thanks", "en"]] as const) {
    const out = await collect(instruction, uiLang);
    assert.doesNotMatch(out, /<slide>/, `short decline should not write slides: ${instruction}`);
    assert.match(out, /<reply>[\s\S]+<\/reply>/, `short decline should include reply: ${instruction}`);
  }
});

test("slides prompts explain how to place uploaded images and preserve existing ones", () => {
  for (const prompt of [REPORT_SYSTEM, PAGE_SYSTEM]) {
    assert.match(prompt, /data-wd-file/);
    assert.match(prompt, /data-wd-img/);
    assert.match(prompt, /image="yes"/);
  }
});

test("runTurn resolves uploaded data-wd-file slots in slides into data-wd-img before saving", async () => {
  const seen: { files: string[]; generate: boolean }[] = [];
  const io: TurnIo = {
    stream: async function* () {
      yield slide('# 封面\n\n<img data-wd-file="img-1" alt="产品照片">');
      yield "<reply>已放好照片</reply>";
      yield end();
    },
    resolveImages: async (o) => {
      seen.push({ files: [...o.files], generate: o.generate });
      return {
        html: o.html.replace('data-wd-file="img-1"', 'data-wd-img="stored-img-1"'),
        generated: 0, uploaded: 1, leftover: 0, over: 0, failed: 0, used: [],
      };
    },
    save: async (t) => {
      assert.deepEqual(t.slides, ['# 封面\n\n<img data-wd-img="stored-img-1" alt="产品照片">']);
      return { versionId: "v1", markdown: t.slides.join("\n\n---\n\n"), data: { values: {}, charts: {} }, notices: [] };
    },
    reply: async () => {},
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: { id: "deck-1", orgId: "org-1", theme: "default", lang: "zh-CN", title: "产品册", markdown: "" } as typeof decks.$inferSelect,
    org: { id: "org-1", name: "小王家具厂", brand: {}, settings: {} } as typeof orgs.$inferSelect,
    userId: "user-1", turnId: "m-1", message: "把照片放第一页", slideIndex: null, uiLang: "zh",
    slides: [], page: true, stored: [], data: { values: {}, charts: {} },
    sources: [{ id: "img-1", name: "product.jpg", kind: "image", pages: [], sheets: null }],
    mayAsk: true, signal: new AbortController().signal,
  }, io);
  assert.equal(outcome.status, "saved");
  assert.deepEqual(seen, [{ files: ["img-1"], generate: false }]);
});

test("runTurn reports >10MB photo failure honestly, omits '已经改好了', and leaves no alt text on unchanged slides", async () => {
  const { resolveImages } = await import("@/lib/pages/images");
  const { MAX_IMAGE_BYTES } = await import("@/lib/pages/image-bytes");
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
  let savedCalled = false;
  let repliedWith = "";
  const events: string[] = [];
  const io: TurnIo = {
    stream: async function* () {
      yield slide('# 封面\n\n<img data-wd-file="big-1" alt="超大产品图">');
      yield "<reply>已经改好了。</reply>";
      yield end();
    },
    resolveImages: (o) => resolveImages(o, {
      generate: async () => { throw new Error("no gen"); },
      readFile: async () => ({ data: big, mime: "image/jpeg" }),
      put: async () => { throw new Error("should not store"); },
      insertImage: async () => { throw new Error("should not insert"); },
      drawn: async () => 0,
    }),
    save: async () => { savedCalled = true; throw new Error("should not save unchanged slide"); },
    reply: async (r) => { repliedWith = r.reply; },
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: { id: "deck-1", orgId: "org-1", theme: "default", lang: "zh-CN", title: "产品册", markdown: "# 封面" } as typeof decks.$inferSelect,
    org: { id: "org-1", name: "小王家具厂", brand: {}, settings: {} } as typeof orgs.$inferSelect,
    userId: "user-1", turnId: "m-big", message: "把照片放到第 1 页", slideIndex: null, uiLang: "zh",
    slides: ["# 封面"], page: true, stored: [], data: { values: {}, charts: {} },
    sources: [{ id: "big-1", name: "over10mb.jpg", kind: "image", pages: [], sheets: null }],
    mayAsk: true, signal: new AbortController().signal,
    onEvent: (ev) => { if (ev.type === "reply") events.push(ev.text); },
  }, io);
  assert.equal(savedCalled, false);
  assert.equal(outcome.status, "replied");
  assert.match(repliedWith, /没有放上/);
  assert.match(repliedWith, /10\s*MB/);
  assert.doesNotMatch(repliedWith, /已经改好了/);
  assert.equal(events.at(-1), repliedWith);
});

test("runTurn strips failed data-wd-file tags and reports >10MB failure when saving other slide changes", async () => {
  const { resolveImages } = await import("@/lib/pages/images");
  const { MAX_IMAGE_BYTES } = await import("@/lib/pages/image-bytes");
  const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
  let savedSlides: string[] = [];
  let savedReply = "";
  const io: TurnIo = {
    stream: async function* () {
      yield slide('# 新品发布\n\n<img data-wd-file="big-1" alt="超大产品图">');
      yield slide('## 核心亮点\n\n- 实木框架');
      yield "<reply>已生成两页幻灯片。</reply>";
      yield end();
    },
    resolveImages: (o) => resolveImages(o, {
      generate: async () => { throw new Error("no gen"); },
      readFile: async () => ({ data: big, mime: "image/jpeg" }),
      put: async () => { throw new Error("should not store"); },
      insertImage: async () => { throw new Error("should not insert"); },
      drawn: async () => 0,
    }),
    save: async (t) => {
      savedSlides = t.slides;
      savedReply = t.reply;
      return { versionId: "v1", markdown: t.slides.join("\n\n---\n\n"), data: { values: {}, charts: {} }, notices: [] };
    },
    reply: async () => {},
    log: async () => {},
    whyNotStart: async () => null,
    charge: async () => null,
    cards: async () => [],
  };
  const outcome = await runTurn({
    deck: { id: "deck-1", orgId: "org-1", theme: "default", lang: "zh-CN", title: "产品册", markdown: "" } as typeof decks.$inferSelect,
    org: { id: "org-1", name: "小王家具厂", brand: {}, settings: {} } as typeof orgs.$inferSelect,
    userId: "user-1", turnId: "m-big-2", message: "做一个两页产品册并放这张图", slideIndex: null, uiLang: "zh",
    slides: [], page: true, stored: [], data: { values: {}, charts: {} },
    sources: [{ id: "big-1", name: "over10mb.jpg", kind: "image", pages: [], sheets: null }],
    mayAsk: true, signal: new AbortController().signal,
  }, io);
  assert.equal(outcome.status, "saved");
  assert.doesNotMatch(savedSlides.join("\n"), /data-wd-file|超大产品图/);
  assert.deepEqual(savedSlides, ["# 新品发布", "## 核心亮点\n\n- 实木框架"]);
  assert.match(savedReply, /没有放上/);
  assert.match(savedReply, /10\s*MB/);
});
