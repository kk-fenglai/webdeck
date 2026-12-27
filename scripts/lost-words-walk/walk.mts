// walk.mts <engine> desktop|phone <folder build.mjs wrote>: types into the real studio while something happens that changes the page, many times, and counts the runs in which words are missing.
//   RUNS=<n> a case at the speed of a script   HUMAN=<n> at that of a person   PLAIN=<n> of either for the cases without anything else   ONLY=<regexp>   SLOW=<cpu slowdown, chromium>   TABS=<n at once>
import { writeFileSync } from "node:fs";
import { launch, serve, type Engine } from "./serve.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const [engine, size, built] = process.argv.slice(2) as [Engine, "desktop" | "phone", string];
const { RUNS = "3", HUMAN = "1", PLAIN = "", ONLY = ".", SLOW = "1", TABS = "3", OUT = "" } = process.env;
const phone = size === "phone";
const b = await launch(engine);
const { site, stop } = await serve(built, {});
/** Longer than any case takes, also on a slow machine. */
const LIMIT = 120_000;
const within = <T,>(p: Promise<T>, ms: number) => { let timer: ReturnType<typeof setTimeout>; return Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`HUNG: nothing for ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(timer)); };
const LINE = "合计 181,500元，含 13% 税", TITLE = "三套设备合计 171,800 元", OTHER = "第一段说明文字。", LAST = "一年保修。";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (from: number, to: number) => from + Math.random() * (to - from);

/** In every tab: whether "saved" was ever said while a text on the screen was not on the server. */
const WATCH = `window.lies = []; window.trace = []; window.outside = 0;
addEventListener("pointerdown", (e) => { if (e.target.tagName === "IFRAME") window.outside++; }, true);
let seen = "", n = 0;
const look = () => {
  const frames = [...document.querySelectorAll("iframe")].map((f) => f.title + (f.n ??= ++n)).join("+"), f = document.querySelector('iframe[title="preview"]'), d = f?.contentDocument, on = d?.activeElement;
  const is = [frames, document.activeElement?.tagName, on?.tagName, on?.isContentEditable ? "edits" : "", document.hasFocus() ? "" : "no window", (d?.body?.childElementCount ?? 0) ? "" : "empty " + d?.URL].filter(Boolean).join(" ");
  if (is !== seen) trace.push(Math.round(performance.now()) + ": " + (seen = is));
};
const plain = (s) => s.replace(/[\\u200b\\s]/g, "");
setInterval(() => {
  const said = [...document.querySelectorAll("header [role=status]")].some((n) => n.textContent === "已保存");
  look();
  if (!said || !window.server) return;
  const d = document.querySelector('iframe[title="preview"]')?.contentDocument, at = d?.activeElement?.closest?.("[data-wd-at],[data-wd-new]");
  const box = document.activeElement?.matches?.("aside textarea[aria-label^='第']") ? document.activeElement : null;
  const field = document.activeElement?.matches?.("aside section input") ? document.activeElement : null;
  const has = plain(window.server.text.replaceAll("{{v:q1}}", "45天"));
  if (at && !has.includes(plain(at.textContent)) && !window.earlier.some((text) => plain(text).includes(plain(at.textContent)))) window.lies.push(at.textContent);
  if (box && box.value.trim() && !plain(window.server.text).includes(plain(box.value))) window.lies.push(box.value);
  if (field && field.value !== String(window.server.data.values.q1.value)) window.lies.push(field.value);
}, 15);`;

/** Words that were typed are not in the page any more. */
class Gone extends Error {}

async function tab() {
  const context = await b.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, ...(phone ? { hasTouch: true, deviceScaleFactor: 2, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.addInitScript(WATCH);
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on("dialog", (d: any) => void d.accept().catch(() => {}));
  const errors: string[] = [];
  page.on("pageerror", (e: unknown) => { if (!String(e).includes("ResizeObserver loop")) errors.push(String(e).slice(0, 200)); });
  const cdp = engine === "chromium" ? await context.newCDPSession(page) : null;
  if (+SLOW > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: +SLOW });
  await page.goto(`${site}/studio`);
  const f = page.frameLocator('iframe[title="preview"]');
  await f.locator("h2", { hasText: TITLE }).waitFor();
  await pause(300);
  const tap = async (l: any, o = {}, again = 3): Promise<void> => { try { await touch(l, o); } catch (e) { if (!again || !/detached|not attached|Cannot find context|context was destroyed|adopt|Node not found|Failed to find frame/.test(String(e))) throw e; await pause(50); await tap(l, o, again - 1); } };
  const touch = async (l: any, o = {}) => { await l.scrollIntoViewIfNeeded(); await (phone && engine !== "firefox" ? l.tap(o) : l.click(o)); };
  const tools = page.getByRole("button", { name: "工具", exact: true });
  /** Playwright can lose sight of a frame of Firefox that was loaded again: the person would still see it, so the place is then clicked by where it is. */
  const reach = async (l: any, css: string, words: string, { last, ...o }: { position?: { x: number; y: number }; last?: boolean } = {}) => {
    try { await l.waitFor({ state: "attached", timeout: 2500 }); } catch {
      const at = await page.evaluate(([css, words, x, y, last]) => {
        const f = document.querySelector<HTMLIFrameElement>('iframe[title="preview"]')!, all = [...f.contentDocument!.querySelectorAll(css as string)].filter((e) => e.textContent!.replace(/\u00a0/g, " ").includes(words as string)), el = all.at(last ? -1 : 0);
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const a = f.getBoundingClientRect(), r = el.getBoundingClientRect(), s = a.width / f.offsetWidth;
        return { x: a.x + s * (x === null ? r.x + Math.min(r.width / 2, 40) : Math.max(r.x, 0) + +x), y: a.y + s * (y === null ? r.y + r.height / 2 : Math.max(r.y, 0) + +y) };
      }, [css, words, o.position?.x ?? null, o.position?.y ?? null, !!last] as const);
      if (!at) throw new Gone(words);
      await page.mouse.click(at.x, at.y);
      return;
    }
    await tap(l, o);
  };
  const it = {
    page, f, errors, tap, cdp,
    /** Clicks that went to the frame and not into its page. */
    missed: 0,
    key: (k: string) => page.keyboard.press(k),
    block: (words: string) => f.locator("[data-wd-at]", { hasText: words }).first(),
    /** Puts the caret at the end of a block, or takes all of it. */
    into: async (words: string, how: "all" | "end", last = false) => { 
      // Firefox, and only as a new page takes the place of the old one: the click goes to the frame and not into its page. Not repaired here, so it is counted and done again, as a person does who sees no caret
      for (let tries = 0; tries < 3; tries++) {
        const outside = await page.evaluate("outside");
        await reach(last ? f.locator("[data-wd-at]", { hasText: words }).last() : it.block(words), "[data-wd-at]", words, { last });
        const missed = await page.evaluate(`outside > ${outside} && !document.querySelector('iframe[title="preview"]')?.contentDocument?.activeElement?.isContentEditable`);
        if (!missed) break;
        it.missed++; await pause(200);
      }
      await page.keyboard.press("ControlOrMeta+a"); if (how === "end") await page.keyboard.press("ArrowRight"); },
    blank: () => reach(f.locator("section.slide").nth(1), "section.slide:nth-of-type(2)", "", { position: { x: 4, y: 4 } }),
    panel: async (name: string) => { if (phone && await tools.isVisible() && !await page.locator("aside").getByRole("tab", { name }).or(page.locator("aside").getByRole("button", { name, exact: true })).first().isVisible()) await tap(tools); await tap(page.locator("aside").getByRole("tab", { name }).or(page.locator("aside").getByRole("button", { name, exact: true })).first()); },
    shut: async () => { if (phone) { await page.keyboard.press("Escape"); await pause(350); } },
    box: page.locator('aside textarea[aria-label^="第"]'),
    pick: async (n: number) => { if (phone) await tap(page.locator("header").getByRole("button", { name: "页面", exact: true })); await tap(page.locator("nav button").nth(n)); },
    text: () => page.evaluate(() => window.server.text) as Promise<string>,
    run: (code: string) => page.evaluate(code),
  };
  return it;
}
type Tab = Awaited<ReturnType<typeof tab>>;
type Speed = "script" | "person";

/** Types `text` a letter at a time; `at` happens before the letter `k` of them, and is over before the last two are typed. A script waits for it at once. A person types on meanwhile, and stops to think once. */
async function type(t: Tab, text: string, speed: Speed, k = -1, at?: () => Promise<unknown>) {
  const letters = [...text], think = Math.floor(rand(3, letters.length - 2));
  let done: Promise<unknown> | undefined;
  for (const [i, c] of letters.entries()) {
    if (i === k) { done = at!(); done.catch(() => {}); if (speed === "script") await done; }
    if (i === letters.length - 2) await done;
    if (speed === "person") await pause(i === think ? rand(900, 1500) : rand(125, 330));
    await t.page.keyboard.type(c);
  }
}
/** Types with an input method: the letters stand there composed, and \`at\` happens while they do. */
async function compose(t: Tab, steps: string[], word: string, at: () => Promise<unknown>, speed: Speed = "script") {
  const beat = () => pause(speed === "person" ? rand(150, 400) : 60);
  const target = `(() => { const i = document.querySelector('iframe[title="preview"]'); const d = document.activeElement === i ? i.contentDocument : document; return d; })()`;
  if (t.cdp) {
    for (const s of steps) { await t.cdp.send("Input.imeSetComposition", { text: s, selectionStart: s.length, selectionEnd: s.length }); await beat(); }
    await at(); if (speed === "person") await pause(rand(300, 900));
    await t.cdp.send("Input.insertText", { text: word });
    return;
  }
  // no input method can be driven in Firefox and WebKit: its events and what it does to the text are played
  const play = (kind: string, was: string, is: string) => t.page.evaluate(`(() => { const d = ${target}, w = d.defaultView, el = d.activeElement, was = ${JSON.stringify(was)}, is = ${JSON.stringify(is)};
    const say = (C, type, o) => el.dispatchEvent(new w[C](type, { bubbles: true, ...o }));
    if (${JSON.stringify(kind)} === "start") say("CompositionEvent", "compositionstart", { data: "" });
    if (el.matches("textarea")) { const p = el.selectionStart - was.length; w.composingInPlay = true; const set = Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, "value").set; set.call(el, el.value.slice(0, p) + is + el.value.slice(p + was.length)); el.setSelectionRange(p + is.length, p + is.length); }
    else { const s = w.getSelection(); if (!s.focusNode) return; if (s.focusNode.nodeType !== 3) { const n = d.createTextNode(""); const r = s.getRangeAt(0); r.insertNode(n); s.collapse(n, 0); } const n = s.focusNode, p = s.focusOffset - was.length; n.data = n.data.slice(0, p) + is + n.data.slice(p + was.length); s.collapse(n, p + is.length); }
    say("InputEvent", "input", { inputType: "insertCompositionText", data: is, isComposing: true });
    if (${JSON.stringify(kind)} === "end") say("CompositionEvent", "compositionend", { data: is }); })()`);
  let was = "";
  for (const [i, s] of steps.entries()) { await play(i ? "more" : "start", was, s); was = s; await beat(); }
  await at(); if (speed === "person") await pause(rand(300, 900));
  await play("end", was, word);
}

/** \`want\`: what has to be on the server at the end, and on the screen. */
type Result = { want: string[]; screen?: string; early?: string[] };
type Case = { name: string; plain?: boolean; once?: boolean; run: (t: Tab, speed: Speed, k: number) => Promise<Result> };
const cases: Case[] = [];
const where = (n: string) => `\n\n---\n\n## ${n}`;

/** What can change the page while somebody types: \`before\` the typing, and \`during\` it. */
const EVENTS: { name: string; before?: (t: Tab) => Promise<unknown>; during?: (t: Tab) => Promise<unknown>; after?: (t: Tab) => Promise<unknown>; want?: string[]; box?: boolean }[] = [
  { name: "nothing else" },
  { name: "a cell changed just before", before: async (t) => { await t.into("171,800元", "all"); await t.page.keyboard.type("181,500元"); await t.blank(); await pause(rand(0, 1700)); }, want: ["| 181,500元 |"], box: false },
  { name: "the text is saved", during: async (t) => { await pause(1150); } },
  { name: "a colleague's words come with a save", during: async (t) => { await t.run(`theirs(${JSON.stringify(OTHER)}, "同事写的话。")`); await pause(1400); }, want: ["同事写的话。"] },
  { name: "a colleague's words come as the page is read again", during: async (t) => { await t.run(`theirs(${JSON.stringify(OTHER)}, "同事写的话。"); answer()`); await pause(200); }, want: ["同事写的话。"] },
  { name: "the AI writes for a colleague", during: async (t) => { await t.run("held = true"); await pause(1500); },
    after: async (t) => { await pause(300); await t.run(`theirs(${JSON.stringify(OTHER)}, "AI 写的话。"); held = false; dispatchEvent(new Event("focus"))`); await pause(700); }, want: ["AI 写的话。"] },
  { name: "another theme arrives", before: async (t) => { await t.run("close_()"); await tapMore(t, "换个风格"); await t.tap(t.page.locator("dialog[open] button").filter({ hasNotText: "关闭" }).nth(3)); await pause(100); }, during: async (t) => { await t.run("open_()"); await pause(250); } },
  { name: "a number changed in the panel arrives", before: async (t) => { await t.run("close_()"); await t.pick(1); await t.panel("数据"); const field = t.page.locator("aside section input"); await field.fill("60"); await field.press("Enter"); await t.shut(); }, during: async (t) => { await t.run("open_()"); await pause(350); }, want: ["NUMBER 60"] },
  { name: "the preview is loaded again just then", before: async (t) => { await t.run(`theirs(${JSON.stringify(OTHER)}, "同事写的话。"); setTimeout(() => answer(), ${Math.round(rand(0, 400))})`); }, want: ["同事写的话。"] },
];
async function tapMore(t: Tab, name: string) { await t.tap(t.page.getByRole("button", { name: "更多", exact: true })); await t.tap(t.page.getByRole("menuitem", { name }).or(t.page.getByRole("button", { name, exact: true })).first()); await t.page.locator("dialog[open]").waitFor(); }

for (const mode of ["web", "present"] as const) for (const e of EVENTS) cases.push({ name: `page (${mode}): ${e.name}`, plain: !e.before && !e.during, run: async (t, speed, k) => {
  if (mode === "present") { await t.tap(t.page.getByRole("button", { name: "放映", exact: true }).first()); await t.pick(1); await pause(500); }
  await e.before?.(t);
  await t.into(TITLE, "all");
  await type(t, LINE, speed, e.during ? k : -1, () => e.during!(t));
  await e.after?.(t);
  await t.blank();
  return { want: [`## ${LINE}\n`, ...(e.want ?? [])], screen: LINE };
} });

for (const e of EVENTS.filter((x) => x.box !== false && !x.name.startsWith("a number"))) cases.push({ name: `box: ${e.name}`, plain: !e.before && !e.during, run: async (t, speed, k) => {
  await e.before?.(t);
  await t.pick(3); await t.panel("高级"); await t.box.waitFor(); await t.tap(t.box); await t.key("ControlOrMeta+End");
  await type(t, LINE, speed, e.during ? k : -1, () => e.during!(t));
  await e.after?.(t);
  await t.tap(t.page.locator('aside textarea[aria-label^="第"] ~ p')); await t.shut();
  return { want: [`${LAST}${LINE}`, ...(e.want ?? [])], screen: `${LAST}${LINE}` };
} });

for (const [name, leave] of [
  ["a click beside the text", async (t: Tab) => { await t.blank(); }],
  ["another slide is picked", async (t: Tab) => { await t.pick(0); await pause(100); }],
  ["the other view is chosen", async (t: Tab) => { await t.tap(t.page.getByRole("button", { name: "放映", exact: true }).first()); await pause(250); await t.tap(t.page.getByRole("button", { name: "网页", exact: true })); await pause(400); }],
] as const) cases.push({ name: `page: ${name}, then on`, run: async (t, speed, k) => {
  await t.into(TITLE, "all");
  await type(t, LINE.slice(0, k), speed);
  await leave(t);
  await t.into(LINE.slice(0, k).trim(), "end");
  // the space at the end may be on the screen or not: a person types one where there is none
  const spaced = /[\s\u00a0]$/.test(await t.run(`document.querySelector('iframe[title="preview"]').contentDocument.activeElement.textContent.replace(/\\u200b/g, "")`) as string);
  await type(t, LINE.slice(0, k).endsWith(" ") && !spaced ? ` ${LINE.slice(k)}` : LINE.slice(k), speed);
  await t.blank();
  return { want: [`## ${LINE}\n`], screen: LINE };
} });

cases.push({ name: "page: undo, and typing goes on", run: async (t, speed, k) => {
  await t.into(TITLE, "all");
  await type(t, LINE.slice(0, 8), speed); await pause(1100);
  await t.page.keyboard.type("多余的字"); await pause(rand(0, 300));
  await t.key("ControlOrMeta+z"); if (speed === "person") await pause(300);
  await type(t, LINE.slice(8), speed);
  await t.blank();
  return { want: [`## ${LINE}\n`], screen: LINE };
} });

cases.push({ name: "page: undo with a space typed at once, and typing goes on", run: async (t, speed) => {
  await t.into(TITLE, "all");
  await type(t, LINE.slice(0, 2), speed === "person" ? speed : "script", 0, async () => {}); await pause(1100);
  await t.page.keyboard.type("多余"); await pause(rand(0, 300));
  await t.key("ControlOrMeta+z"); await t.page.keyboard.type(" "); await pause(600);
  await type(t, LINE.slice(3), speed);
  await t.blank();
  return { want: [`## ${LINE}\n`], screen: LINE };
} });

/* The page is told what a browser tells it when the person goes to another window: played, as a browser without a screen has only one. */
cases.push({ name: "page: another window and back while a colleague's words come, and typing goes on", run: async (t, speed, k) => {
  await t.into(TITLE, "all");
  await type(t, LINE, speed, k, async () => {
    const say = (type: string, has: boolean) => t.run(`(() => { document.hasFocus = () => ${has}; const d = document.querySelector('iframe[title="preview"]').contentDocument, el = d.activeElement; el.dispatchEvent(new d.defaultView.FocusEvent("${type}", { bubbles: true })); })()`);
    await say("focusout", false); await t.run(`theirs(${JSON.stringify(OTHER)}, "同事写的话。"); answer()`); await pause(600); await say("focusin", true); await pause(50);
  });
  await t.blank();
  return { want: [`## ${LINE}\n`, "同事写的话。"], screen: LINE };
} });

cases.push({ name: "page: the next page is on its way as the caret goes into this one", run: async (t, speed) => {
  await t.run(`theirs(${JSON.stringify(OTHER)}, "同事写的话。"); answer()`); await pause(rand(120, 260));
  await t.into(TITLE, "all");
  await type(t, LINE, speed);
  await t.blank();
  return { want: [`## ${LINE}\n`, "同事写的话。"], screen: LINE };
} });

cases.push({ name: "data: a number typed while the AI writes for a colleague, and another slide after it", run: async (t, speed) => {
  await t.pick(1); await t.panel("数据"); const field = t.page.locator("aside section input"); await t.tap(field); await t.key("ControlOrMeta+a");
  await t.page.keyboard.type("6"); await t.run('held = true; dispatchEvent(new Event("focus"))'); await pause(speed === "person" ? 400 : 60);
  await t.page.keyboard.type("0"); await pause(100);
  await t.run('held = false; dispatchEvent(new Event("focus"))'); await pause(200);
  await t.key("Enter").catch(() => {}); await pause(300);
  return { want: ["NUMBER 60"] };
} });
cases.push({ name: "data: a number that could not be saved is still there after another slide", run: async (t) => {
  await t.pick(1); await t.panel("数据"); const field = t.page.locator("aside section input");
  await t.tap(field); await t.key("ControlOrMeta+a"); await t.page.keyboard.type("6o"); await t.key("Enter"); await pause(100);
  await t.shut(); await t.pick(0); await pause(200); await t.pick(1); await t.panel("数据"); await pause(100);
  const warned = await t.run('(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; })()');
  return { want: [`FIELD 6o`], early: warned ? [] : ["a question before the tab is closed"] };
} });

/* Somebody else's words arrive again and again, and the caret never leaves the title: everybody's words are on the server while it is still there, and on the screen once it leaves. */
for (const [name, first, second] of [
  ["other slides", [OTHER, "同事写的话。"], ["- 先付三成", "- 先付五成"]],
  ["the slide typed in", ["价格含 13% 税", "价格含税"], ["| DC-500 | 2台 |", "| DC-500 | 3台 |"]],
] as const) for (const mode of ["web", "present"] as const) cases.push({ name: `page (${mode}): a colleague changes ${name} twice and the caret stays`, run: async (t, speed, k) => {
  if (mode === "present") { await t.tap(t.page.getByRole("button", { name: "放映", exact: true }).first()); await t.pick(1); await pause(500); }
  await t.into(TITLE, "all");
  const cut = Math.min(k, [...LINE].length - 6), saved = async () => { for (const end = Date.now() + 4000; Date.now() < end && await t.run("server.text !== server.saves.at(-1)"); ) await pause(50); await pause(1300); };
  await type(t, LINE.slice(0, cut), speed); await saved();
  await t.run(`theirs(${JSON.stringify(first[0])}, ${JSON.stringify(first[1])}); answer()`); await pause(name === "the slide typed in" ? 300 * +SLOW : rand(0, 500));
  await type(t, LINE.slice(cut, cut + 3), speed); await saved();
  await t.run(`theirs(${JSON.stringify(second[0])}, ${JSON.stringify(second[1])}); answer()`); await pause(name === "the slide typed in" ? 300 * +SLOW : rand(0, 500));
  await type(t, LINE.slice(cut + 3), speed);
  const want = [`## ${LINE}\n`, first[1], second[1]], early = await missingOf(t, want);
  await t.blank(); await pause(600);
  return { want, screen: LINE, early: early.length ? early : await onScreen(t, [LINE, first[1], second[1].replace(/^- |^\| | \|$/g, "").split(" | ").at(-1)!]) };
} });

/* A colleague changes the third slide above and below the line with the caret, twice, and the caret stays there. */
const AROUND = [["## 交货与付款", "## 交货和付款方式"], [OTHER, "同事写的话。"]], AGAIN = [["## 交货和付款方式", "## 怎么交货和付款"], ["同事写的话。", "同事又改了一次。"]];
const settled = async (t: Tab) => { for (const end = Date.now() + 5000; Date.now() < end && await t.run("server.text !== (server.saves.at(-1) ?? server.text)");) await pause(50); await pause(1300); };
const arrives = async (t: Tab, changes: string[][]) => { for (const [from, to] of changes) await t.run(`theirs(${JSON.stringify(from)}, ${JSON.stringify(to)})`); await t.run("answer()"); await pause(300 * +SLOW); };
const third = ([title, last]: string[], lines: string[]) => `${title}\n\n- 甲方备好场地\n- 签合同后 30 天交货\n${lines.map((l) => `- ${l}\n`).join("")}- 含安装调试\n\n${last}\n`;
const keys = async (t: Tab, key: string, n: number, speed: Speed) => { for (let i = 0; i < n; i++) { if (speed === "person") await pause(rand(150, 330)); await t.key(key); } };
const DUE = "先付三成", MORE = "，余款验收后付";
for (const mode of ["web", "present"] as const) for (const [what, first, then, lines] of [
  ["typing", async (t: Tab, s: Speed) => { await t.into(DUE, "end"); await type(t, MORE.slice(0, 3), s); await settled(t); }, async (t: Tab, s: Speed) => { await type(t, MORE.slice(3), s); }, [DUE + MORE]],
  ["taking letters out", async (t: Tab) => { await t.into(DUE, "end"); }, async (t: Tab, s: Speed) => { await keys(t, "Backspace", 2, s); }, ["先付"]],
  ["other words in its place", async (t: Tab) => { await t.into(DUE, "all"); }, async (t: Tab, s: Speed) => { await type(t, "全款验收后付清", s); }, ["全款验收后付清"]],
  ["a line added", async (t: Tab) => { await t.into(DUE, "end"); }, async (t: Tab, s: Speed) => { await t.key("Enter"); await type(t, "余款验收后付清", s); }, [DUE, "余款验收后付清"]],
  ["the line taken out", async (t: Tab) => { await t.into(DUE, "all"); }, async (t: Tab, s: Speed) => { await keys(t, "Backspace", 2, s); if (engine === "webkit") { await t.blank(); await pause(600); await t.into("签合同后 30 天交货", "end"); } }, []],
] as [string, (t: Tab, s: Speed) => Promise<void>, (t: Tab, s: Speed) => Promise<void>, string[]][]) cases.push({ name: `page (${mode}): changed above and below the caret, ${what}`, run: async (t, speed) => {
  if (mode === "present") { await t.tap(t.page.getByRole("button", { name: "放映", exact: true }).first()); await t.pick(2); await pause(500); }
  await first(t, speed);
  await arrives(t, AROUND);
  await then(t, speed);
  const once = await missingOf(t, [third(AROUND.map((c) => c[1]), lines)]);
  if (once.length) return { want: [], early: once };
  await settled(t);
  await arrives(t, AGAIN);
  // the caret of a line that was taken out is in the line before it
  await type(t, "，另行通知", speed);
  const all = lines.length ? lines.map((l, i) => (i === lines.length - 1 ? `${l}，另行通知` : l)) : [];
  const text = lines.length ? third(AGAIN.map((c) => c[1]), all) : third(AGAIN.map((c) => c[1]), []).replace("天交货\n", "天交货，另行通知\n");
  const early = await missingOf(t, [text]);
  await t.blank(); await pause(600);
  return { want: [text], early: early.length ? early : await onScreen(t, ["怎么交货和付款", "同事又改了一次。", "，另行通知"]) };
} });
cases.push({ name: "box, composing: changed above and below the caret", once: true, run: async (t) => {
  await t.pick(2); await t.panel("高级"); await t.box.waitFor(); await t.tap(t.box); await t.key("ControlOrMeta+End"); for (let i = 0; i < 3; i++) await t.key("ArrowUp"); await t.key("End");
  await t.page.keyboard.type("含"); await settled(t);
  await compose(t, ["z", "zhi", "zhi bao"], "质保", () => arrives(t, AROUND));
  await settled(t);
  return { want: [third(AROUND.map((c) => c[1]), [`${DUE}含质保`])] };
} });
for (const answer of ["用我的", "用最新的"]) cases.push({ name: `page: a colleague put other words in the line typed in, the person is asked and says ${answer}`, run: async (t, speed) => {
  await t.into(DUE, "end");
  // another line too: when theirs is the only change, the page shows it under the caret at once
  await arrives(t, [["- 先付三成", "- 全款预付"], AROUND[1]]);
  await type(t, MORE, speed);
  const asked = await t.page.getByText("两边都改了").first().waitFor({ timeout: 6000 }).then(() => true, () => false);
  if (!asked) return { want: [], early: ["the question which one to keep"] };
  const theirs = await missingOf(t, ["- 全款预付\n- 含安装调试\n\n同事写的话。"]), mine = await onScreen(t, [DUE + MORE]);
  await t.run(`others.length = 0; if (${answer === "用最新的"}) earlier.push(${JSON.stringify(DUE + MORE)})`);
  await t.tap(t.page.getByRole("button", { name: answer, exact: true }));
  return { want: [`- 签合同后 30 天交货\n- ${answer === "用我的" ? `${DUE + MORE}\n- 含安装调试\n\n${OTHER}` : "全款预付\n- 含安装调试\n\n同事写的话。"}\n`], early: [...theirs, ...mine], screen: answer === "用我的" ? DUE + MORE : "全款预付" };
} });
/** The person is asked, the colleague's words are on the server until they answer, and the answer is what is there afterwards. */
async function asked(t: Tab, theirs: string, mine: string, answer: string): Promise<Result> {
  const seen = await t.page.getByText("两边都改了").first().waitFor({ state: "attached", timeout: 6000 }).then(() => true, () => false);
  const kept = await missingOf(t, [theirs]);
  if (!seen || kept.length) return { want: [], early: [...(seen ? [] : ["the question which one to keep"]), ...kept] };
  await t.shut();
  await t.run(`others.length = 0; earlier.push(${JSON.stringify(mine)})`);
  await t.tap(t.page.getByRole("button", { name: answer, exact: true }));
  return { want: [answer === "用我的" ? mine : theirs] };
}
const boxOf = async (t: Tab, n: number) => { await t.pick(n); await t.panel("高级"); await t.box.waitFor(); await t.tap(t.box); await t.key("ControlOrMeta+End"); };
const steps = ["z", "zhi", "zhi bao"];
for (const answer of ["用我的", "用最新的"]) cases.push({ name: `box emptied and written anew with an input method while a colleague's slide comes, the person says ${answer}`, run: async (t, speed) => {
  await boxOf(t, 3); await t.key("ControlOrMeta+a"); await t.key("Backspace"); if (speed === "person") await pause(rand(200, 700));
  await compose(t, steps, "质保", () => arrives(t, [[LAST, "同事写的两年保修。"]]), speed);
  return asked(t, "## 服务\n\n同事写的两年保修。\n", "---\n\n质保", answer);
} });
/* A line that says the same as another one: a colleague changes the first and writes it once more under a new heading. */
const SAME = "- 一年保修\n- 一年保修", NEWER = "- 两年保修\n- 一年保修\n\n新增设备：\n\n- 一年保修";
const equalLines = async (t: Tab) => { await arrives(t, [[LAST, SAME]]); await t.run("others.length = 0; overwritten.length = 0"); await pause(500); };
for (const mode of ["web", "present"] as const) for (const answer of ["用我的", "用最新的"]) cases.push({ name: `page (${mode}): a repeated line is typed in and a colleague writes it once more under a new heading, the person says ${answer}`, run: async (t, speed) => {
  await equalLines(t);
  if (mode === "present") { await t.tap(t.page.getByRole("button", { name: "放映", exact: true }).first()); await t.pick(3); await pause(500); }
  await t.into("一年保修", "end", true);
  await arrives(t, [[SAME, NEWER]]);
  await type(t, "，免费上门服务", speed);
  return asked(t, `## 服务\n\n${NEWER}\n`, "## 服务\n\n- 一年保修\n- 一年保修，免费上门服务\n", answer);
} });
for (const answer of ["用我的", "用最新的"]) cases.push({ name: `box: a repeated line is composed in and a colleague writes it once more under a new heading, the person says ${answer}`, run: async (t, speed) => {
  await equalLines(t); await boxOf(t, 3);
  await compose(t, steps, "质保", () => arrives(t, [[SAME, NEWER]]), speed);
  return asked(t, `## 服务\n\n${NEWER}\n`, "## 服务\n\n- 一年保修\n- 一年保修质保\n", answer);
} });
cases.push({ name: "page: typing goes on while the answer is on its way, and what was chosen stays", run: async (t, speed) => {
  await t.into(DUE, "end");
  await arrives(t, [["- 先付三成", "- 全款预付"], AROUND[1]]);
  await type(t, MORE, speed);
  if (!await t.page.getByText("两边都改了").first().waitFor({ timeout: 6000 }).then(() => true, () => false)) return { want: [], early: ["the question which one to keep"] };
  await t.run("close_()");
  await t.tap(t.page.getByRole("button", { name: "用最新的", exact: true }));
  await t.into(DUE, "end");
  await type(t, "，另行通知", speed);
  await t.run("open_()"); await pause(1500);
  return asked(t, "- 全款预付\n- 含安装调试\n\n同事写的话。\n", `- ${DUE + MORE}，另行通知\n- 含安装调试\n`, "用最新的");
} });
cases.push({ name: "page: a colleague puts other words under the caret and changes nothing else, and it is typed on", run: async (t, speed) => {
  await t.into(DUE, "end");
  await arrives(t, [["- 先付三成", "- 全款预付"]]);
  const seen = await onScreen(t, ["全款预付"]);
  await type(t, MORE, speed);
  return { want: [`- 签合同后 30 天交货\n- 全款预付${MORE}\n`], early: seen, screen: `全款预付${MORE}` };
} });
cases.push({ name: "probe: a line taken out by Backspace with nobody else there", once: true, run: async (t) => { await t.into(DUE, "all"); await keys(t, "Backspace", 2, "person"); return { want: ["- 签合同后 30 天交货\n- 含安装调试\n\n第一段"] }; } });
cases.push({ name: "data: a number not saved, and its slide is deleted", run: async (t) => {
  await t.pick(1); await t.panel("数据"); const field = t.page.locator("aside section input");
  await t.tap(field); await t.key("ControlOrMeta+a"); await t.page.keyboard.type("6o"); await t.key("Enter"); await pause(100);
  await t.panel("高级"); await t.tap(t.page.getByRole("button", { name: "删除此页" })); await settled(t);
  const warned = await t.run('(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; })()');
  const says = await t.run('document.querySelector("header [role=status]")?.textContent');
  return { want: ["## 交货与付款"], early: warned || says !== "已保存" ? [`it says ${says}, ${warned ? "and asks before the tab is closed" : ""}`] : [] };
} });

cases.push({ name: "page: a colleague changes the slide typed in before it is saved, and the person is asked", run: async (t, speed, k) => {
  await t.into(TITLE, "all");
  await type(t, LINE, speed, k, async () => { await t.run('theirs("价格含 13% 税", "价格含税"); answer()'); await pause(250); });
  const asked = await t.page.getByText("两边都改了").first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  return { want: ["价格含税"], early: asked ? await onScreen(t, [LINE]) : ["the question which one to keep"] };
} });

/* An input method at work. */
const WORD = "质保";
for (const [name, at, want] of [
  ["the text is saved", async (t: Tab) => { await pause(1300); }, []],
  ["a colleague's words come", async (t: Tab) => { await t.run(`theirs(${JSON.stringify(OTHER)}, "同事写的话。"); answer()`); await pause(500); }, ["同事写的话。"]],
  ["the AI begins to write for a colleague", async (t: Tab) => { await t.run('held = true; dispatchEvent(new Event("focus"))'); await pause(500); await t.run('held = false; dispatchEvent(new Event("focus"))'); await pause(200); }, []],
] as const) for (const place of ["page", "box"] as const) cases.push({ name: `${place}, composing: ${name}`, once: true, run: async (t) => {
  if (place === "page") await t.into(LAST, "end"); else { await t.pick(3); await t.panel("高级"); await t.box.waitFor(); await t.tap(t.box); await t.key("ControlOrMeta+End"); }
  await t.page.keyboard.type("含");
  await compose(t, ["z", "zhi", "zhi bao"], WORD, () => at(t));
  await t.page.keyboard.type("两年");
  if (place === "page") await t.blank(); else { await t.tap(t.page.locator('aside textarea[aria-label^="第"] ~ p')); await t.shut(); }
  return { want: [`${LAST}含${WORD}两年`, ...want], screen: `${LAST}含${WORD}两年` };
} });
for (const place of ["page", "box"] as const) if (engine === "chromium") cases.push({ name: `${place}, composing: a click beside the text`, once: true, run: async (t) => {
  if (place === "page") await t.into(LAST, "end"); else { await t.pick(3); await t.panel("高级"); await t.box.waitFor(); await t.tap(t.box); await t.key("ControlOrMeta+End"); }
  await t.page.keyboard.type("含");
  await t.cdp.send("Input.imeSetComposition", { text: "zhi", selectionStart: 3, selectionEnd: 3 }); await pause(100);
  if (place === "page") await t.blank(); else { await t.tap(t.page.locator('aside textarea[aria-label^="第"] ~ p')); await t.shut(); }
  return { want: [`${LAST}含zhi`], screen: `${LAST}含zhi` };
} });

const traceOf = (t: Tab) => within(t.page.evaluate(() => (window as any).trace.slice(-9).join(" | ")) as Promise<string>, 4000).catch((e) => `none, the page does not answer: ${String(e).slice(0, 120)}`);
/** What of `want` the server does not have within 3.5 s. */
async function missingOf(t: Tab, want: string[]) {
  for (const end = Date.now() + 3500; ; await pause(60)) {
    const has = await t.text(), more = await t.page.evaluate(() => `NUMBER ${window.server.data.values.q1.value} FIELD ${document.querySelector<HTMLInputElement>("aside section input")?.value}`);
    const missing = want.filter((w) => !(/^(NUMBER|FIELD)/.test(w) ? more : has).includes(w));
    if (!missing.length || Date.now() > end) return missing;
  }
}
async function onScreen(t: Tab, want: string[]) {
  for (const end = Date.now() + 3500; ; await pause(60)) {
    const seen = (await t.page.evaluate(() => document.querySelector<HTMLIFrameElement>('iframe[title="preview"]')?.contentDocument?.body?.textContent ?? "") as string).replace(/\u200b/g, "").replace(/\u00a0/g, " ");
    const missing = want.filter((w) => !seen.includes(w)).map((w) => `on the screen: ${w}, there is ${/合计[^\n]{0,30}/.exec(seen)?.[0]}`);
    if (!missing.length || Date.now() > end) return missing;
  }
}

/** `runs`: those that came to their end. One that `broke` off says nothing and is done again, three times at most; `never` came to an end. */
type Row = { name: string; speed: Speed; runs: number; lost: number; lied: number; over: number; errors: number; broke: number; never: number; missed: number; how: Set<string>; why: Set<string> };
const started = Date.now();
let over = 0, all = 0;
const rows: Row[] = [], jobs: (() => Promise<void>)[] = [];
for (const c of cases.filter((c) => new RegExp(ONLY).test(c.name))) for (const speed of ["script", "person"] as const) {
  if (c.once && speed === "person") continue;
  const n = c.plain && PLAIN ? +PLAIN : speed === "script" ? +RUNS : +HUMAN;
  if (!n) continue;
  const row: Row = { name: c.name, speed, runs: 0, lost: 0, lied: 0, over: 0, errors: 0, broke: 0, never: 0, missed: 0, how: new Set(), why: new Set() };
  rows.push(row);
  const once = async (i: number, tries = 3): Promise<void> => {
    let t: Tab | null = null, ended = false;
    try {
      t = await within(tab(), 40_000);
      const { want, screen, early } = await within(c.run(t, speed, 1 + (i * 5) % ([...LINE].length - 3)), LIMIT);
      let missing = early?.length ? early.map((w) => `before the end: ${w}`) : await within(missingOf(t, want), 20_000);
      if (screen && !missing.length) missing = await within(onScreen(t, [screen]), 20_000);
      const text = await within(t.text(), 10_000), { lies, overwritten } = await within(t.page.evaluate(() => ({ lies: (window as any).lies, overwritten: (window as any).overwritten })), 10_000) as { lies: string[]; overwritten: string[] };
      ended = true; row.runs++;
      if (missing.length) { row.lost++; row.how.add(`${JSON.stringify(missing)} in ${JSON.stringify(text.split("\n").filter((l) => /^## |^- |^$|一年|一段|同事|AI/.test(l)))}`.slice(0, 700) + ` TRACE ${await traceOf(t)}`); }
      if (lies.length) { row.lied++; row.how.add(`"saved" over ${JSON.stringify(lies[0])}`.slice(0, 200)); }
      if (overwritten.length) { row.over++; row.how.add(`saved over somebody else's ${JSON.stringify(overwritten[0])}`); }
      if (t.errors.length) { row.errors++; row.how.add(t.errors[0]); }
    } catch (e) {
      if (e instanceof Gone) { ended = true; row.runs++; row.lost++; row.how.add(`typed, and not in the page any more: ${JSON.stringify(e.message)} TRACE ${await traceOf(t!)}`); }
      else row.broke++;
      if (!ended) row.why.add(String((e as Error).message).replace(/\s+/g, " ").slice(0, 400) + (t ? ` TRACE ${await traceOf(t)}` : ""));
      if (OUT && t && !ended) await t.page.screenshot({ path: `${OUT}-broke-${c.name.replace(/\W+/g, "-")}.png` }).catch(() => {});
    }
    row.missed += t?.missed ?? 0;
    if (t) await within(t.page.context().close(), 10_000).catch((e: unknown) => { row.why.add(`closing the tab: ${String(e).slice(0, 200)}`); });
    if (!ended) { if (tries > 1) await once(i, tries - 1); else row.never++; }
    if (++over % 50 === 0) console.log(`... ${over} of ${all}, ${Math.round((Date.now() - started) / 1000)} s`);
  };
  for (let i = 0; i < n; i++) jobs.push(() => once(i));
}
all = jobs.length;
await Promise.all(Array.from({ length: +TABS }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await j(); }));
await within(b.close(), 10_000).catch(() => console.log("the browser did not close")); stop();
const bad = (r: Row) => r.lost + r.lied + r.over + r.errors + r.never;
const words = (r: Omit<Row, "name" | "speed" | "how" | "why">) => `${r.runs} runs, ${r.lost} lost words, ${r.lied} said saved too early, ${r.over} saved over a colleague, ${r.errors} errors, ${r.broke} broke off and done again, ${r.never} never ended${r.missed ? `, ${r.missed} clicks missed the page and were done again` : ""}`;
for (const r of rows) {
  console.log(`${bad(r) ? "FAIL" : "ok  "} ${engine} ${size} ${r.speed.padEnd(6)} ${r.name}: ${words(r)}`);
  for (const h of [...r.how].slice(0, 2)) console.log(`       ${h}`);
  for (const h of [...r.why].slice(0, 3)) console.log(`       broke off: ${h}`);
}
for (const s of ["script", "person"] as const) {
  const of = rows.filter((r) => r.speed === s), sum = (k: "runs" | "lost" | "lied" | "over" | "errors" | "broke" | "never" | "missed") => of.reduce((n, r) => n + r[k], 0);
  if (of.length) console.log(`TOTAL ${engine} ${size} ${s}: ${words({ runs: sum("runs"), lost: sum("lost"), lied: sum("lied"), over: sum("over"), errors: sum("errors"), broke: sum("broke"), never: sum("never"), missed: sum("missed") })}`);
}
console.log(`${Math.round((Date.now() - started) / 1000)} s`);
if (OUT) writeFileSync(`${OUT}.json`, JSON.stringify(rows.map((r) => ({ ...r, how: [...r.how], why: [...r.why] }))));
process.exit(rows.some(bad) ? 1 : 0);
