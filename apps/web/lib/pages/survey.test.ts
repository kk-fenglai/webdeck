import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { describeAnswers, nameKey, parseQuestions, parseSubmission, SURVEY_RUNTIME, tally, type Question, type ResponseRow } from "./survey";

const PAGE = `<div data-wd-survey>
  <fieldset data-wd-question="budget">
    <legend>Which <b>budget</b> &amp; when?</legend>
    <label><input type="radio" name="budget" value="low"> 50k</label>
    <label><input type="radio" name="budget" value="high"> <span>120k</span></label>
  </fieldset>
  <FIELDSET class="q" data-wd-question='channels'>
    <legend>Which channels?</legend>
    <label><input type="checkbox" name="channels" value="email"> Email</label>
    <input type="checkbox" name="channels" value="ads">
  </FIELDSET>
</div>`;

const QS: Question[] = [
  { id: "budget", text: "Which budget & when?", multiple: false, options: [{ value: "low", label: "50k" }, { value: "high", label: "120k" }] },
  { id: "channels", text: "Which channels?", multiple: true, options: [{ value: "email", label: "Email" }, { value: "ads", label: "ads" }] },
];

test("parseQuestions reads id, legend text, type and labelled options", () => {
  assert.deepEqual(parseQuestions(PAGE), QS);
});

test("parseQuestions leaves out what it cannot trust", () => {
  const html = [
    `<fieldset><legend>no id</legend><label><input type="radio" value="a"> A</label></fieldset>`,
    `<fieldset data-wd-question="Bad Id"><label><input type="radio" value="a"> A</label></fieldset>`,
    `<fieldset data-wd-question="mixed"><input type="radio" value="a"><input type="checkbox" value="b"></fieldset>`,
    `<fieldset data-wd-question="none"><input type="text" value="a"><input type="radio" value="Not OK"></fieldset>`,
    `<fieldset data-wd-question="ok"><input type="radio" value="a"><input type="radio" value="a"><input type="radio" value="b"><input type="text" name="x"></fieldset>`,
    `<fieldset data-wd-question="ok"><input type="radio" value="z"></fieldset>`,
    `<fieldset data-wd-question="open"><input type="radio" value="a">`,
  ].join("");
  assert.deepEqual(parseQuestions(html), [{ id: "ok", text: "", multiple: false, options: [{ value: "a", label: "a" }, { value: "b", label: "b" }] }]);
});

test("parseQuestions caps questions and options", () => {
  const opts = Array.from({ length: 40 }, (_, i) => `<input type="checkbox" value="o${i}">`).join("");
  const html = Array.from({ length: 60 }, (_, i) => `<fieldset data-wd-question="q${i}">${opts}</fieldset>`).join("");
  const qs = parseQuestions(html);
  assert.equal(qs.length, 50);
  assert.equal(qs[0].options.length, 30);
});

test("parseQuestions finishes quickly on long hostile input", () => {
  const inputs = [
    `<fieldset data-wd-question="a">`.repeat(5000),
    `<fieldset data-wd-question="a"><legend>${"<b".repeat(20000)}</legend><input type="radio" value="a"></fieldset>`,
    `<fieldset data-wd-question="a">${"<label>".repeat(10000)}${`<input type="radio" value="a">`.repeat(5000)}</fieldset>`,
    `<fieldset data-wd-question="a"${" ".repeat(50000)}x>`,
    `<fieldset data-wd-question="a"><legend>${"x".repeat(100000)}</legend><input type="radio" value="a"></fieldset>`,
    "<".repeat(50000),
  ];
  for (const html of inputs) {
    const t = Date.now();
    parseQuestions(html);
    assert.ok(Date.now() - t < 200, `slow on ${JSON.stringify(html.slice(0, 30))}: ${Date.now() - t}ms`);
  }
});

test("parseSubmission accepts known answers and normalises the name", () => {
  assert.deepEqual(parseSubmission({ name: "  Ann \n Lee ", answers: { budget: ["low"], channels: ["ads", "email", "ads"] } }, QS),
    { ok: true, name: "Ann Lee", answers: { budget: ["low"], channels: ["ads", "email"] } });
  assert.deepEqual(parseSubmission({ name: "Ann", answers: { budget: [], channels: ["ads"] } }, QS),
    { ok: true, name: "Ann", answers: { channels: ["ads"] } });
});

test("parseSubmission rejects each kind of bad submission with its code", () => {
  const bad = (body: unknown) => { const r = parseSubmission(body, QS); return r.ok ? "ok" : r.error; };
  assert.equal(bad(null), "invalid");
  assert.equal(bad([]), "invalid");
  assert.equal(bad({ answers: { budget: ["low"] } }), "name");
  assert.equal(bad({ name: "   ", answers: { budget: ["low"] } }), "name");
  assert.equal(bad({ name: "x".repeat(61), answers: { budget: ["low"] } }), "name");
  assert.equal(bad({ name: "x".repeat(60), answers: { budget: ["low"] } }), "ok");
  assert.equal(bad({ name: "A", answers: [] }), "invalid");
  assert.equal(bad({ name: "A", answers: { nope: ["low"] } }), "invalid");
  assert.equal(bad({ name: "A", answers: { toString: ["low"] } }), "invalid");
  assert.equal(bad({ name: "A", answers: { budget: "low" } }), "invalid");
  assert.equal(bad({ name: "A", answers: { budget: ["mid"] } }), "invalid");
  assert.equal(bad({ name: "A", answers: { budget: [1] } }), "invalid");
  assert.equal(bad({ name: "A", answers: { budget: ["low", "high"] } }), "invalid");
  assert.equal(bad({ name: "A", answers: { budget: ["low", "low"] } }), "ok");
  assert.equal(bad({ name: "A", answers: {} }), "empty");
  assert.equal(bad({ name: "A", answers: { channels: [] } }), "empty");
});

test("nameKey ignores case and spacing", () => {
  assert.equal(nameKey("  Ann   LEE "), nameKey("ann lee"));
  assert.notEqual(nameKey("Ann"), nameKey("Anne"));
});

test("tally counts each person's latest submission only", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m));
  const rows: ResponseRow[] = [
    { name: "ann lee", answers: { budget: ["high"] }, createdAt: at(5) },
    { name: "Bob", answers: { budget: ["low"], channels: ["email", "ads"] }, createdAt: at(4) },
    { name: " Ann  Lee", answers: { budget: ["low"], channels: ["email"] }, createdAt: at(3) },
    { name: "Cy", answers: { channels: ["ads", "gone"] }, createdAt: at(2) },
  ];
  const t = tally(QS, rows);
  assert.equal(t.people, 3);
  assert.deepEqual(t.questions.map((q) => [q.question.id, q.respondents, q.options.map((o) => o.count)]), [
    ["budget", 2, [1, 1]],
    ["channels", 2, [1, 2]],
  ]);
  assert.deepEqual(tally(QS, []).questions[0].options.map((o) => o.count), [0, 0]);
});

test("describeAnswers shows labels in question order, raw values for what the page no longer asks", () => {
  assert.deepEqual(describeAnswers(QS, { old: ["x"], channels: ["ads", "fax"], budget: ["high"] }), [
    { id: "budget", text: "Which budget & when?", labels: ["120k"] },
    { id: "channels", text: "Which channels?", labels: ["ads", "fax"] },
    { id: "old", text: "old", labels: ["x"] },
  ]);
});

// A small stand-in for the DOM the runtime touches.
type El = { tag: string; children: El[]; attrs: Record<string, string>; [k: string]: unknown };
function el(tag: string, extra: Record<string, unknown> = {}): El {
  const e: El = {
    tag, children: [], attrs: {}, textContent: "",
    appendChild(c: El) { e.children.push(c); return c; },
    setAttribute(k: string, v: string) { e.attrs[k] = v; },
    getAttribute(k: string) { return e.attrs[k] ?? null; },
    listeners: {} as Record<string, (ev: unknown) => void>,
    addEventListener(t: string, fn: (ev: unknown) => void) { (e.listeners as Record<string, (ev: unknown) => void>)[t] = fn; },
    attachShadow() { e.shadow = el("#shadow"); return e.shadow; },
    ...extra,
  };
  return e;
}

function runtime(lang: string) {
  const input = (value: string, checked = false) => ({ value, checked });
  const budget = [input("low"), input("high")];
  const channels = [input("email"), input("ads")];
  const fieldsets = [["budget", budget], ["channels", channels]].map(([id, ins]) => {
    const f = el("fieldset", { querySelectorAll: () => ins });
    f.attrs["data-wd-question"] = id as string;
    return f;
  });
  const host = el("div");
  const created: El[] = [];
  const posted: unknown[] = [];
  let onMessage: (e: unknown) => void = () => {};
  const timers: (() => void)[] = [];
  const parent = { postMessage: (m: unknown, target: string) => { assert.equal(target, "*"); posted.push(m); } };
  const document = {
    documentElement: { lang },
    querySelectorAll: (sel: string) => (sel === "fieldset[data-wd-question]" ? fieldsets : []),
    querySelector: (sel: string) => (sel === "[data-wd-survey]" ? host : null),
    createElement: (tag: string) => {
      const e = el(tag, { value: "", focus() { focused = e; } });
      created.push(e);
      return e;
    },
  };
  let focused: El | null = null;
  vm.runInNewContext(SURVEY_RUNTIME, {
    document, parent,
    addEventListener: (t: string, fn: (e: unknown) => void) => { if (t === "message") onMessage = fn; },
    setTimeout: (fn: () => void) => { timers.push(fn); return timers.length; },
    clearTimeout() {},
  });
  const byTag = (tag: string) => created.find((e) => e.tag === tag)!;
  const button = byTag("button"), name = byTag("input"), status = byTag("p");
  return {
    host, button, name, status, posted, budget, channels, timers,
    focused: () => focused,
    click: () => (button.listeners as Record<string, () => void>).click(),
    reply: (data: unknown, source: unknown = parent) => onMessage({ source, data }),
  };
}

test("the runtime adds a name field and submit button to the survey container", () => {
  const r = runtime("zh-CN");
  assert.equal(r.host.children.length, 1);
  const box = r.host.children[0].shadow as El;
  assert.ok(box, "the page's own styles for label, input and button must not reach the field");
  assert.ok(box.children.includes(r.button) && box.children.includes(r.status));
  assert.equal(r.button.textContent, "提交");
  assert.equal(r.name.required, true);
  assert.equal(r.name.maxLength, 60);
  assert.equal(r.status.attrs.role, "status");
});

test("the runtime asks for a name, then for an answer, before sending anything", () => {
  const r = runtime("en");
  r.budget[1].checked = true;
  r.click();
  assert.equal(r.focused(), r.name);
  assert.equal(r.status.textContent, "Please enter your name first");
  r.budget[1].checked = false;
  r.name.value = "  Ann  ";
  r.click();
  assert.equal(r.status.textContent, "Please answer at least one question");
  assert.deepEqual(r.posted, []);
});

test("the runtime posts the answers to its parent and shows the parent's reply", () => {
  const r = runtime("en");
  r.name.value = " Ann   Lee ";
  r.budget[0].checked = true;
  r.channels[0].checked = true;
  r.channels[1].checked = true;
  r.click();
  assert.equal(JSON.stringify(r.posted), JSON.stringify([{ type: "wd:answers", id: 1, name: "Ann Lee", answers: { budget: ["low"], channels: ["email", "ads"] } }]));
  assert.equal(r.button.disabled, true);
  r.reply({ type: "wd:answers:done", id: 1, ok: true }, {});
  assert.equal(r.button.disabled, true, "a reply from another window is ignored");
  r.reply({ type: "wd:answers:done", id: 1, ok: true });
  assert.equal(r.status.textContent, "Submitted. You can change your answers and submit again.");
  assert.equal(r.button.disabled, false);
  assert.equal(r.name.value, " Ann   Lee ", "the name stays for the next submission");

  r.click();
  r.reply({ type: "wd:answers:done", id: 2, ok: false, error: "preview" });
  assert.equal(r.status.textContent, "This is a preview. Answers are not sent from here.");
  r.click();
  r.reply({ type: "wd:answers:done", id: 3, ok: false, error: "toString" });
  assert.match(String(r.status.textContent), /^We didn.t hear back/);
});

test("the runtime gives up after its timeout and ignores a late reply", () => {
  const r = runtime("zh");
  r.name.value = "李雷";
  r.budget[0].checked = true;
  r.click();
  r.timers[0]();
  assert.match(String(r.status.textContent), /^没有收到结果/);
  r.reply({ type: "wd:answers:done", id: 1, ok: true });
  assert.match(String(r.status.textContent), /^没有收到结果/);
});
