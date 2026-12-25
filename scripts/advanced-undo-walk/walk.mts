// Temporary: undo in the slides studio, in real browsers: the text box, the preview, the page and the buttons share one record.
//   walk.mts chromium | firefox | webkit desktop | phone <folder build.mjs wrote>     ONLY=<part of a name> runs those steps
import { appendFileSync } from "node:fs";
import { DECK } from "./deck";
import { launch, serve, type Engine } from "./serve.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const [engine, size, built] = process.argv.slice(2) as [Engine, "desktop" | "phone", string];
const part = `${engine}-${size}`, phone = size === "phone";
const SLIDES = DECK.trim().split("\n\n---\n\n"), [A, B, , LONG] = SLIDES;
/** The deck with some of its slides replaced. */
const deck = (...changed: (string | undefined)[]) => `${SLIDES.map((s, i) => changed[i] ?? s).join("\n\n---\n\n")}\n`;
const PASTE = "## Pasted one\n\nalpha\n\n---\n\n## Pasted two\n\nbeta";
const UNDO = "ControlOrMeta+z", REDO = "ControlOrMeta+Shift+z";
const NOTHING = "Nothing to undo.", NO_REDO = "Nothing to redo.";

/** Takes down the undo and redo keys pressed in the box, and whether the studio took each. */
const WATCH = `window.keys = [];
const isBox = (e) => e.target.matches?.("aside textarea[aria-label^=Slide]");
addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && /^[zy]$/i.test(e.key) && isBox(e)) window.keys.push(e.defaultPrevented); });`;

let expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => Promise<boolean>, ms = 5000) => { for (const end = Date.now() + ms; ;) { if (await ok()) return true; if (Date.now() >= end) return false; await pause(40); } };
/** Longer than typing goes on with the step before. */
const stop1 = () => pause(1080);
/** The studios of one browser share its clipboard, so they copy and paste one after another. */
let clipboard: Promise<unknown> = Promise.resolve();
const alone = <T,>(run: () => Promise<T>): Promise<T> => { const mine = clipboard.then(run); clipboard = mine.catch(() => {}); return mine; };
const browser = await launch(engine);
const { site, stop } = await serve(built, {});

async function studio(lang = "en", query = "") {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, ...(phone ? { hasTouch: true, deviceScaleFactor: 2, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.addInitScript(WATCH);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (e: unknown) => errors.push(String(e).slice(0, 200)));
  const zh = lang === "zh", L = (en: string, cn: string) => (zh ? cn : en);
  const load = async () => {
    await page.goto(`${site}/studio?tab=text&lang=${lang}${query}`);
    if (!query) await until(async () => await inFrame("w.webdeck?.total") === SLIDES.length);
  };
  const box = page.locator(`aside textarea[aria-label^="${L("Slide", "第")}"]`), frame = page.frameLocator('iframe[title="preview"]');
  const inFrame = (code: string) => page.evaluate((c: string) => { const w = document.querySelector<HTMLIFrameElement>('iframe[title="preview"]')?.contentWindow as any; return w?.document.body ? new Function("w", "d", `return ${c}`)(w, w.document) : null; }, code);
  const tools = async () => { if (!await box.isVisible()) await page.getByRole("button", { name: L("Tools", "工具"), exact: true }).click(); await box.waitFor(); };
  const closeTools = async () => { if (phone && await box.isVisible()) { await page.keyboard.press("Escape"); await box.waitFor({ state: "hidden" }); } };
  const all = async () => { await box.click(); await page.keyboard.press("ControlOrMeta+a"); };
  /** Puts `text` on the clipboard from a field of its own. */
  const copy = async (text: string) => {
    await page.evaluate((s: string) => { const f = document.createElement("textarea"); f.id = "copy"; f.style.cssText = "position:fixed;top:0;left:0;z-index:999"; f.value = s; document.body.append(f); f.focus(); f.select(); }, text);
    await page.keyboard.press("ControlOrMeta+c");
    await page.evaluate(() => document.getElementById("copy")!.remove());
  };
  const it = {
    page, box, frame, inFrame, errors, tools, closeTools, all, load,
    value: () => box.inputValue() as Promise<string>,
    says: (text: string) => until(async () => await box.inputValue() === text),
    saved: () => page.evaluate(() => window.saves.at(-1)?.text ?? null) as Promise<string | null>,
    saves: (text: string) => until(async () => await page.evaluate(() => window.saves.at(-1)?.text ?? null) === text),
    shows: (words: string, yes = true) => until(async () => ((await inFrame("d.body.innerText")) as string ?? "").includes(words) === yes),
    paste: (text: string) => alone(async () => { await copy(text); await all(); await page.keyboard.press("ControlOrMeta+v"); if (!await it.says(text)) throw new Error(`the paste did not get in: ${JSON.stringify(await box.inputValue())}`); }),
    /** Pastes into a block of the preview, over all of it. */
    pasteIn: (block: any, text: string) => alone(async () => { await copy(text); await block.click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.press("ControlOrMeta+v"); }),
    caret: () => page.evaluate(() => { const b = document.activeElement as HTMLTextAreaElement; return b.matches("aside textarea") ? b.selectionStart : null; }) as Promise<number | null>,
    keys: () => page.evaluate(() => (window as any).keys) as Promise<boolean[]>,
    outside: () => (phone ? page.locator("aside textarea[aria-label^=Slide] ~ p") : page.locator("header h1")).click(),
    /** The studio's button, the one that can be seen. */
    button: async (name: string) => page.locator(phone && await box.isVisible() ? "aside" : "main").getByRole("button", { name, exact: true }),
    /** Whether `text` can be read on the screen, and not only in the page. */
    reads: (text: string) => until(() => page.evaluate((s: string) => [...document.querySelectorAll<HTMLElement>(".note span, .note")].some((n) => { const r = n.getBoundingClientRect(); const hit = r.width && document.elementFromPoint(r.left + 20, r.top + r.height / 2); return n.textContent!.startsWith(s) && !!hit && (n.contains(hit) || hit.contains(n)); }), text)),
    announced: () => page.locator("p.sr-only[role=status]").textContent() as Promise<string>,
    pick: async (n: number) => { await closeTools(); if (phone) await page.locator("header").getByRole("button", { name: L("Slides", "页面"), exact: true }).click(); await page.locator("nav button").nth(n).click(); },
    picked: () => page.evaluate(() => [...document.querySelectorAll("nav button")].findIndex((b) => b.getAttribute("aria-current") === "true")) as Promise<number>,
    /** Whether the element of the preview that holds `words` is on the screen and has faded in. */
    seen: (words: string) => until(async () => await inFrame(`[...d.querySelectorAll("section.slide h1,section.slide h2,section.slide p,section.slide li")].some((e) => { const r = e.getBoundingClientRect(); let o = 1; for (let n = e; n; n = n.parentElement) o *= +w.getComputedStyle(n).opacity; return e.innerText.includes(${JSON.stringify(words)}) && o > 0.6 && r.height > 0 && r.top >= -1 && r.bottom <= w.innerHeight + 1; })`) === true),
    shot: async (name: string) => { const data: Buffer = await page.screenshot({ type: "jpeg", quality: 45 }); if (process.env.SHOTS) appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join("")); },
    close: () => context.close(),
  };
  await load();
  if (!query) await tools();
  return it;
}
type Studio = Awaited<ReturnType<typeof studio>>;

const jobs: (() => Promise<string[]>)[] = [];
/** `checks` parts of the walk in a studio of their own; one that breaks off leaves its checks not run, which the count at the end shows. */
const step = (name: string, checks: number, run: (check: Check, s: Studio) => Promise<void>, on = true) => on && (!process.env.ONLY || new RegExp(process.env.ONLY).test(name)) && jobs.push(async () => {
  expected += checks + 3;
  const said: string[] = [];
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; said.push(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}${ok ? "" : ` ${JSON.stringify(more)?.slice(0, 700)}`}`); };
  let s: Studio | null = null;
  try {
    s = await studio();
    await run(check, s);
    check("no error on the page", !s.errors.length, s.errors);
    check("the studio took every undo and redo key in the box", (await s.keys()).every(Boolean), await s.keys());
    const wide = await s.page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    check("nothing to scroll sideways", wide[0] <= wide[1], wide);
  } catch (e) {
    said.push(`FAIL ${part}: ${name} broke off ${String((e as Error).stack ?? e).slice(0, 600)}`);
    await s?.shot(`broke-${name.replace(/\W+/g, "-")}`).catch(() => {});
  }
  if (mine !== checks + 3) said.push(`FAIL ${part}: ${name}: ${checks + 3} checks expected, ${mine} ran`);
  await s?.close().catch((e) => said.push(`note ${part}: ${name}: did not close: ${String(e).slice(0, 200)}`));
  return said;
});
const press = (s: Studio, key: string) => s.page.keyboard.press(key);
const words = (s: Studio, text: string) => s.frame.locator("[data-wd-at]", { hasText: text }).first();

step("a whole text pasted", 9, async (check, s) => {
  await s.paste(PASTE);
  check("the preview shows it, as two slides", await s.shows("beta") && await s.inFrame("w.webdeck.total") === SLIDES.length + 1);
  await pause(300);
  await press(s, UNDO);
  check("one undo takes it back whole", await s.says(A), await s.value());
  check("the preview and the saved text follow", await s.shows("First words") && await s.shows("beta", false) && await s.saves(DECK), await s.saved());
  const at = await s.caret();
  check("the caret is still in the box, inside the text", at !== null && at <= A.length, at);
  await press(s, UNDO);
  check("another undo changes nothing and says why, to be seen and to be heard", await s.reads(NOTHING) && await s.announced() === NOTHING && await s.value() === A, await s.announced());
  await press(s, REDO);
  check("one redo brings it back", await s.says(PASTE), await s.value());
  check("and the preview and the saved text again", await s.shows("beta") && await s.saves(deck(PASTE)), await s.saved());
  check("why there was nothing to undo is gone", await s.announced() === "");
  await press(s, REDO);
  check("another redo changes nothing and says why", await s.reads(NO_REDO) && await s.value() === PASTE, await s.value());
});

step("words typed", 5, async (check, s) => {
  await s.all();
  await s.page.keyboard.type("# Typed words", { delay: 25 });
  await stop1();
  await s.page.keyboard.type("\n\nand more", { delay: 25 });
  await s.shows("and more");
  await press(s, UNDO);
  check("a stop ends a step", await s.says("# Typed words"), await s.value());
  await press(s, UNDO);
  check("without one it is all one step", await s.says(A), await s.value());
  await press(s, REDO); await press(s, REDO);
  check("redo goes the same way", await s.says("# Typed words\n\nand more"), await s.value());
  await press(s, UNDO);
  await s.page.keyboard.type("!");
  await press(s, REDO);
  check("typing ends redo", await s.reads(NO_REDO) && await s.value() === "# Typed words!", await s.value());
  await press(s, UNDO); await press(s, UNDO); await press(s, UNDO);
  check("undo goes back to the first text", await s.says(A) && await s.saves(DECK), await s.saved());
});

step("a paste and a word replaced right after typing", 3, async (check, s) => {
  await s.box.click();
  await press(s, "ControlOrMeta+End");
  await s.page.keyboard.type("one", { delay: 20 });
  await s.paste("# Two");
  await press(s, "End");
  for (let i = 0; i < 3; i++) await press(s, "Shift+ArrowLeft");
  await s.page.keyboard.type("Three", { delay: 20 });
  await press(s, UNDO);
  check("the word that took the place of another is one step", await s.says("# Two"), await s.value());
  await press(s, UNDO);
  check("the paste is one", await s.says(`${A}one`), await s.value());
  await press(s, UNDO);
  check("and what was typed before", await s.says(A), await s.value());
});

step("undo outside the box, then in it", 3, async (check, s) => {
  const text = "# Kitchens\n\nBoxed";
  await s.paste(text);
  await s.shows("Boxed");
  await s.outside();
  await press(s, UNDO);
  check("outside takes the paste back", await s.says(A) && await s.saves(DECK), [await s.value(), await s.saved()]);
  await s.box.click();
  await press(s, UNDO); await press(s, UNDO);
  check("in the box no text is made that never was", await s.reads(NOTHING) && await s.value() === A, await s.value());
  await press(s, REDO);
  check("redo in the box brings the paste back", await s.says(text) && await s.saves(deck(text)), await s.saved());
});

step("a paste, words changed in the preview, undo in the box", 4, async (check, s) => {
  const text = "# Kitchens\n\nBoxed", both = "# Kitchens too\n\nBoxed";
  await s.paste(text);
  await s.shows("Boxed");
  await s.closeTools();
  await words(s, "Kitchens").click();
  await press(s, "End");
  await s.page.keyboard.type(" too", { delay: 40 });
  await s.saves(deck(both));
  await s.tools();
  await s.box.click();
  await press(s, UNDO);
  check("the first takes back the words in the preview", await s.says(text) && await s.shows("Kitchens too", false), await s.value());
  await press(s, UNDO);
  check("the second takes back the paste", await s.says(A) && await s.saves(DECK), [await s.value(), await s.saved()]);
  await press(s, REDO); await press(s, REDO);
  check("redo brings both", await s.says(both) && await s.shows("Kitchens too"), await s.value());
  check("and they are saved", await s.saves(deck(both)), await s.saved());
});

step("two slides pasted, out of the box and back", 3, async (check, s) => {
  await s.paste(PASTE);
  await s.shows("beta");
  await s.outside();
  await s.box.click();
  await press(s, UNDO);
  check("one undo takes both back", await s.says(A) && await s.saves(DECK), [await s.value(), await s.saved()]);
  await press(s, REDO);
  check("one redo brings both", await s.saves(deck(PASTE)) && await s.inFrame("w.webdeck.total") === SLIDES.length + 1, await s.saved());
  await press(s, UNDO); await press(s, UNDO);
  check("and no text is put behind another", await s.says(A) && await s.saves(DECK), [await s.value(), await s.saved()]);
});

step("keys faster than the preview", 2, async (check, s) => {
  for (const text of ["# One", "# Two", "# Three"]) await s.paste(text);
  for (let i = 0; i < 5; i++) await press(s, UNDO);
  check("undo goes back to the first text and stops there", await s.says(A) && await s.saves(DECK), [await s.value(), await s.saved()]);
  for (let i = 0; i < 5; i++) await press(s, REDO);
  check("redo to the last", await s.says("# Three") && await s.shows("Three") && await s.saves(deck("# Three")), await s.saved());
});

step("in the preview", 6, async (check, s) => {
  await s.closeTools();
  await words(s, "First words").click();
  await press(s, "End");
  await s.page.keyboard.type(" pine", { delay: 40 });
  check("what is typed is saved, and the caret stays", await s.saves(deck(`${A} pine`)) && await s.inFrame("!!d.activeElement && d.activeElement.isContentEditable") === true, await s.saved());
  await s.pasteIn(words(s, "Oak"), "Walnut");
  check("a paste is saved", await s.saves(deck(`${A} pine`, B.replace("Oak", "Walnut"))), await s.saved());
  await press(s, UNDO);
  check("undo there takes the paste back", await s.saves(deck(`${A} pine`)) && await s.shows("Oak"), await s.saved());
  check("and the block is in view", await s.seen("Oak"));
  await press(s, UNDO);
  check("the next one what was typed", await s.saves(DECK) && await s.shows("pine", false), await s.saved());
  await press(s, UNDO);
  check("then it says that there is nothing left", await s.reads(NOTHING));
});

step("the browser's own undo, as from its menu", 3, async (check, s) => {
  await s.paste("# One");
  // at once, before the preview loads: WebKit forgets it then
  await s.page.evaluate(() => { document.execCommand("insertText", false, "!"); });
  await s.says("# One!");
  await s.page.evaluate(() => document.execCommand("undo"));
  const one = await until(async () => await s.value() !== "# One!", 1500);
  check("takes back a step of the studio's, or does nothing", one ? [A, "# One"].includes(await s.value()) : true, await s.value());
  console.log(`note ${part}: the browser's undo command in the box gave ${JSON.stringify(await s.value())}`);
  for (let i = 0; i < 3; i++) await press(s, UNDO);
  check("the keys go on from there to the first text", await s.says(A) && await s.saves(DECK), [await s.value(), await s.saved()]);
  await press(s, REDO);
  check("and forward again", await s.says("# One") , await s.value());
});

/** An input method, which only Chromium lets a script play. */
step("an input method", 6, async (check, s) => {
  const c = await s.page.context().newCDPSession(s.page), composes = async () => { for (const text of ["n", "ni", "ni h", "ni hao"]) { await c.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }); await pause(40); } };
  await s.box.click();
  await press(s, "ControlOrMeta+End");
  await composes();
  await c.send("Input.insertText", { text: "你好" });
  check("the word is in the slides", await s.says(`${A}你好`) && await s.saves(deck(`${A}你好`)), await s.value());
  await composes();
  await (await s.button("Undo")).click({ force: true });
  check("undo while it composes takes back only that", await s.says(`${A}你好`), await s.value());
  await pause(300);
  check("and nothing of it comes back", await s.value() === `${A}你好`, await s.value());
  await press(s, UNDO);
  check("the word goes as one", await s.says(A) && await s.saves(DECK), await s.value());
  await s.all();
  await composes();
  await c.send("Input.insertText", { text: "替" });
  await press(s, UNDO);
  check("a word put in the place of all is one step", await s.says(A), await s.value());
  await press(s, REDO);
  check("and comes again", await s.says("替"), await s.value());
}, engine === "chromium");

/** The AI answers a request with `markdown`. */
async function ai(s: Studio, markdown: string, hold?: Promise<void>) {
  await s.page.route("**/api/slides/**/chat", async (r: any) => { await hold; await r.fulfill({ contentType: "text/event-stream", body: `event: turn\ndata: {"messageId":"m"}\n\nevent: reply\ndata: {"text":"done as asked"}\n\nevent: done\ndata: ${JSON.stringify({ markdown, mark: "ai", data: { values: {}, charts: {} }, notices: [] })}\n\n` }); });
  const tab = (name: string) => s.page.locator("aside").getByRole("button", { name, exact: true }).click();
  await tab("AI");
  const ask = s.page.locator("aside textarea").last();
  await ask.fill("change it");
  await ask.press("Enter");
  if (hold) return () => tab("Advanced");
  await s.page.getByText("done as asked").waitFor();
  await tab("Advanced");
}
const AI = "The AI has changed the same slide since", THEIRS = "The same slide has been changed elsewhere since", RESTORED = "Restoring an earlier version replaced the same slide";

step("the AI writes another slide", 3, async (check, s) => {
  await s.paste("# Mine");
  await ai(s, deck("# Mine", "## By the AI"));
  await s.box.click();
  await press(s, UNDO);
  check("undo in the box takes back one's own", await s.says(A), await s.value());
  check("and leaves the AI's", await s.saves(deck(undefined, "## By the AI")) && await s.shows("By the AI"), await s.saved());
  await press(s, REDO);
  check("redo too", await s.saves(deck("# Mine", "## By the AI")), await s.saved());
});

step("the AI writes the same slide", 5, async (check, s) => {
  await s.paste("# Mine");
  let go = () => {};
  const back = await ai(s, deck("# By the AI"), new Promise<void>((r) => { go = r; }));
  await back!();
  const button = await s.button("Undo");
  await button.click({ force: true });
  check("while it writes, the button says so", await s.reads("The AI is writing.") && await button.getAttribute("aria-disabled") === "true", await s.announced());
  go();
  check("the box has the AI's", await s.says("# By the AI"), await s.value());
  await s.box.click();
  await press(s, UNDO);
  check("the key says why there is nothing", await s.reads(AI) && (await s.announced()).endsWith("open More → Versions."), await s.announced());
  await s.shot("ai-same-slide");
  await s.outside();
  await press(s, UNDO);
  check("nothing changed", await s.value() === "# By the AI" && await s.shows("By the AI"), await s.value());
  await s.page.locator(".note:visible").getByRole("button", { name: "Close" }).last().click();
  check("it can be closed", await s.announced() === "");
});

step("a colleague changes slides", 3, async (check, s) => {
  await s.page.evaluate((m: string) => { window.latest = m; }, deck(undefined, "## By Bo"));
  await s.paste("# Mine");
  await s.saves(deck("# Mine", "## By Bo"));
  await press(s, UNDO);
  check("another slide: undo leaves it", await s.says(A) && await s.saves(deck(undefined, "## By Bo")), await s.saved());
  await s.page.evaluate((m: string) => { window.latest = m; }, deck("# By Bo", "## By Bo"));
  await press(s, REDO);
  await s.page.getByRole("button", { name: "Use the latest" }).last().click({ trial: false });
  check("the same slide: theirs is there", await s.says("# By Bo"), await s.value());
  await s.box.click();
  await press(s, UNDO);
  check("and undo says why it stays", await s.reads(THEIRS) && await s.value() === "# By Bo", await s.announced());
}, !phone);

step("an earlier version is restored", 4, async (check, s) => {
  await s.paste("# Mine");
  await s.saves(deck("# Mine"));
  await s.page.evaluate((m: string) => { window.older = m; }, DECK);
  await s.closeTools();
  s.page.on("dialog", (d: any) => void d.accept());
  await s.page.getByRole("button", { name: "More", exact: true }).click();
  await s.page.getByRole("menuitem", { name: "Versions" }).click();
  await s.page.getByRole("button", { name: "Restore this version" }).click();
  check("while it is being restored, undo is grey", await until(async () => await s.page.locator("main").getByRole("button", { name: "Undo", exact: true }).getAttribute("title").catch(() => null) === "Restoring a version. You can undo and redo once it's done.", 1500));
  check("the old text is there", await s.shows("First words"));
  await press(s, UNDO);
  check("undo does not take that back, and says so", await s.reads(RESTORED), await s.announced());
  check("and nothing changed", await s.shows("First words") && !(await s.inFrame("d.body.innerText") as string).includes("Mine"));
});

step("after a reload", 2, async (check, s) => {
  await s.paste("# Mine");
  await s.saves(deck("# Mine"));
  await s.load();
  await s.tools();
  await s.box.click();
  const text = await s.value();
  await press(s, UNDO);
  check("nothing to undo", await s.reads(NOTHING), await s.announced());
  check("and the text is as it was", await s.value() === text, await s.value());
});

step("the step is on another slide", 8, async (check, s) => {
  await s.pick(3);
  await s.tools();
  await s.box.click();
  await until(async () => await s.value() === LONG);
  const at = LONG.indexOf("Clause 28,") + "Clause 28".length;
  await s.box.evaluate((b: HTMLTextAreaElement, i: number) => { b.setSelectionRange(i, i); }, at);
  await s.page.keyboard.type(" changed", { delay: 20 });
  await s.shows("Clause 28 changed");
  await s.pick(0);
  check("the first slide is in view", await s.seen("First words") && await s.picked() === 0, await s.picked());
  check("and the clause is not", !await s.inFrame(`[...d.querySelectorAll("section.slide p")].some((e) => { const r = e.getBoundingClientRect(); return e.innerText.includes("Clause 28") && r.top >= 0 && r.bottom <= w.innerHeight; })`));
  await (await s.button("Undo")).click({ force: true });
  check("one press takes it back", await s.saves(DECK), await s.saved());
  check("the page list goes there", await until(async () => await s.picked() === 3), await s.picked());
  check("what was taken back is in view in the preview", await s.shows("Clause 28 changed", false) && await s.seen("Clause 28,"), await s.inFrame("[w.scrollY, w.innerHeight]"));
  await s.tools();
  check("the box is on that slide", await s.says(LONG), (await s.value()).slice(0, 80));
  await s.box.click();
  await s.box.evaluate((b: HTMLTextAreaElement) => { b.scrollTop = 0; b.setSelectionRange(0, 0); });
  await press(s, REDO);
  check("redo in the box brings it, with the caret behind it", await until(async () => (await s.value()).slice(0, (await s.caret()) ?? 0).endsWith("Clause 28 changed")), await s.caret());
  check("and the box is scrolled there", await s.box.evaluate((b: HTMLTextAreaElement) => { const top = b.scrollTop, all = b.value, end = b.selectionStart; b.value = all.slice(0, end); const y = b.scrollHeight; b.value = all; return y > top && y <= top + b.clientHeight + 12; }));
});

step("a slide is taken out", 3, async (check, s) => {
  s.page.on("dialog", (d: any) => void d.accept());
  await s.pick(1);
  await s.tools();
  await s.page.getByRole("button", { name: "Delete slide" }).click();
  await s.shows("Cabinets", false);
  await s.pick(2);
  await (await s.button("Undo")).click({ force: true });
  check("undo brings it back where it was", await s.saves(DECK), await s.saved());
  check("and into view", await s.seen("Cabinets") && await until(async () => await s.picked() === 1), await s.picked());
  await (await s.button("Redo")).click({ force: true });
  check("redo takes it out again", await s.shows("Cabinets", false));
});

step("the single slide", 3, async (check, s) => {
  await s.closeTools();
  await s.page.getByRole("group", { name: "Preview mode" }).getByRole("button", { name: "Slides", exact: true }).click();
  await until(async () => await s.inFrame("w.webdeck?.mode") === "present");
  await s.pick(1);
  await s.tools();
  await s.paste("## Solo");
  check("shows what was pasted, alone", await s.shows("Solo") && await s.inFrame("d.querySelectorAll('.wd-active').length") === 1);
  await s.pick(2);
  await (await s.button("Undo")).click({ force: true });
  check("undo goes to that slide", await until(async () => await s.inFrame("w.webdeck?.index") === 2) && await s.picked() === 1, await s.inFrame("w.webdeck?.index"));
  check("and takes it back", await s.saves(DECK) && await s.shows("Cabinets"), await s.saved());
});

step("the buttons", 7, async (check, s) => {
  const look = async (name: string) => { const b = await s.button(name); return { off: await b.getAttribute("aria-disabled"), disabled: await b.isDisabled({ timeout: 100 }).catch(() => null), title: await b.getAttribute("title"), at: await b.boundingBox() }; };
  const inPanel = await look("Undo");
  check("grey from the start, with the reason", inPanel.off === "true" && inPanel.title === NOTHING, inPanel);
  await (await s.button("Undo")).click({ force: true });
  check("pressed, it says why", await s.reads(NOTHING));
  await s.closeTools();
  const undo = await look("Undo"), redo = await look("Redo");
  await (await s.button("Redo")).click({ force: true });
  check("the one over the preview too", await s.reads(NO_REDO));
  const views = await Promise.all(["Slides", "Web page"].map((name) => s.page.getByRole("group", { name: "Preview mode" }).getByRole("button", { name, exact: true }).boundingBox()));
  const row = [undo.at, redo.at, ...views].map((b) => b!);
  check("all four stand in one row, whole and beside each other", row.every((b, i) => b.x >= 0 && b.x + b.width <= (phone ? 390 : 1366) && b.height >= 30 && (!i || b.x >= row[i - 1].x + row[i - 1].width - 1)), row);
  await s.tools();
  await s.paste("# Mine");
  const on = await look("Undo");
  check("with a step, it is not grey", on.off === "false" && on.title === "Undo", on);
  await (await s.button("Undo")).click({ force: true });
  check("pressed, it takes the step back", await s.says(A));
  check("and the box keeps the caret", await s.caret() !== null);
});

step("the row over the box on narrow phones", 6, async (check, s) => {
  for (const width of [320, 360, 390]) {
    await s.page.setViewportSize({ width, height: 844 });
    const { lines, inside } = await s.box.evaluate((b: HTMLElement) => {
      const row = b.parentElement!.firstElementChild!, all = document.createTreeWalker(row, NodeFilter.SHOW_TEXT), lines: number[] = [];
      for (let n = all.nextNode(); n; n = all.nextNode()) { const r = document.createRange(); r.selectNode(n); lines.push(new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size); }
      return { lines, inside: row.scrollWidth <= row.clientWidth };
    });
    check(`${width} wide: no words on two lines, nothing pushed out`, inside && lines.every((n: number) => n <= 1), { lines, inside });
    const bin = s.page.getByRole("button", { name: "Delete slide", exact: true });
    check(`${width} wide: the button is there under its full name${width < 360 ? ", as an icon" : ""}`, await bin.isVisible() && await bin.locator("span").isVisible() === width >= 360);
  }
}, phone);

step("undo pressed to the end, over and over in one place", 4, async (check, s) => {
  for (const text of ["# One", "# Two"]) await s.paste(text);
  await s.closeTools();
  const at = async () => (await (await s.button("Undo")).boundingBox())!;
  const before = await at(), [x, y] = [before.x + before.width / 2, before.y + before.height / 2];
  const places = [];
  for (let i = 0; i < 5; i++) { await s.page.mouse.click(x, y); await pause(120); places.push(await at()); }
  check("every press takes a step back until there is none", await s.saves(DECK) && await s.reads(NOTHING), await s.saved());
  check("the button has not moved", places.every((p) => p.x === before.x && p.y === before.y), [before, places]);
  const note = (await s.page.locator("main .note").first().boundingBox())!;
  check("why there is no more stands below it", note.y >= before.y + before.height, note);
  await s.page.mouse.click(x, y);
  check("and it is still the button that is pressed there", await s.page.evaluate(([x, y]: number[]) => !!document.elementFromPoint(x, y)?.closest('button[aria-label="Undo"]'), [x, y]));
});

/** Every notice there is over the preview, one studio each. */
const HELD = JSON.stringify({ state: "held", name: "Bo", elapsedMs: 5000, versionId: null });
const NOTICES: [string, string, (s: Studio) => Promise<unknown>][] = [
  ["save failed", "", async (s) => { await s.page.evaluate(() => { window.failing = true; }); await s.paste("# Mine"); }],
  ["conflict", "", async (s) => { await s.page.evaluate((m: string) => { window.latest = m; }, deck("# By Bo")); await s.paste("# Mine"); }],
  ["someone else has the AI change it", "", async (s) => { await s.page.route("**/lock", (r: any) => r.fulfill({ contentType: "application/json", body: HELD })); await s.page.evaluate(() => dispatchEvent(new Event("focus"))); }],
  ["the AI has rewritten it", "", (s) => s.page.evaluate((versions: object[]) => { dispatchEvent(new CustomEvent("answered", { detail: { versions, currentVersion: 3 } })); }, ["AI", "kept:before-ai"].map((note, i) => ({ id: `v${3 - i}`, version: 3 - i, note, at: "2026-01-01T00:00:00.000Z", published: false })))],
  ["restored", "", async (s) => { await s.page.evaluate((m: string) => { window.older = m; }, DECK); await s.closeTools(); s.page.on("dialog", (d: any) => void d.accept()); await s.page.locator("header").getByRole("button", { name: /^(More|更多)$/ }).click(); await s.page.getByRole("menuitem", { name: /^(Versions|版本)$/ }).click(); await s.page.getByRole("button", { name: /^(Restore this version|回退到这版)$/ }).click(); await pause(1000); }],
  ["a PDF on its way", "", async (s) => { await s.page.route("**/pdf*", () => {}); await s.closeTools(); await s.page.locator("header").getByRole("button", { name: /^(More|更多)$/ }).click(); await s.page.getByRole("menuitem", { name: /PDF/ }).click(); }],
  ["a PDF that failed", "", async (s) => { await s.page.route("**/pdf*", (r: any) => r.fulfill({ status: 504 })); await s.closeTools(); await s.page.locator("header").getByRole("button", { name: /^(More|更多)$/ }).click(); await s.page.getByRole("menuitem", { name: /PDF/ }).click(); }],
  ["several at once", "", async (s) => { await NOTICES[6][2](s); await s.tools(); await NOTICES[0][2](s); await s.closeTools(); await s.page.locator("main [role=alert]").nth(1).waitFor(); for (let i = 0; i < 2; i++) await s.page.locator("main .lang").first().getByRole("button").first().click({ force: true }); }],
  ["no slides", "&empty", async (s) => { await s.page.route("**/lock", (r: any) => r.fulfill({ contentType: "application/json", body: HELD })); await s.page.evaluate(() => dispatchEvent(new Event("focus"))); }],
];
const shown = async (check: Check, s: Studio, [what, query, make]: (typeof NOTICES)[number]) => {
  const views = s.page.locator("main .lang").last(), was = await views.boundingBox();
  await make(s);
  await s.closeTools();
  // a save is sent a second after the last change
  await until(async () => await s.page.locator("main .note:visible, main .note-warn:visible").count() > 0, 2500);
  await pause(300);
  const [now, notes, view] = [await views.boundingBox(), await s.page.locator("main .note, main .note-warn").evaluateAll((all: HTMLElement[]) => all.filter((n) => n.offsetParent).map((n) => { const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, cut: n.scrollWidth > n.clientWidth + 1 }; })), await s.page.locator("main").evaluate((m: HTMLElement) => { const i = m.querySelector("iframe")?.parentElement?.getBoundingClientRect(), r = m.getBoundingClientRect(); return { top: i?.top ?? r.bottom, bottom: i?.bottom ?? r.bottom, left: r.left, right: r.right }; })];
  check(`${what}: the buttons stay`, was!.x === now!.x && was!.y === now!.y, [was, now]);
  let above = now!.y + now!.height;
  check(`${what}: each notice is whole, below what comes before it and above the preview`, (query || notes.length > 0 || (!phone && what.startsWith("someone else"))) && notes.every((n: { top: number; bottom: number; left: number; right: number; cut: boolean }) => { const ok = n.top >= above && n.left >= view.left && n.right <= view.right && !n.cut; above = n.bottom; return ok; }) && above <= view.top && view.bottom - view.top > 150, { notes, view });
  return notes.length;
};
for (const notice of NOTICES.filter(([, query]) => !query)) step(`notice, ${notice[0]}`, 2, async (check, s) => { await shown(check, s, notice); });

if (process.env.PICTURES) for (const lang of ["zh", "en"] as const) jobs.push(async () => {
  const s = await studio(lang), zh = lang === "zh", dir = process.env.PICTURES!, name = (what: string) => ({ path: `${dir}/${what}-${lang}-${size}.png` });
  const undo = zh ? "撤销" : "Undo";
  await (await s.button(undo)).click({ force: true });
  if (phone) for (const width of [320, 360, 390]) {
    await s.page.setViewportSize({ width, height: 844 });
    const row = await s.box.evaluate((b: HTMLElement) => [...b.parentElement!.firstElementChild!.children].map((e) => { const r = e.getBoundingClientRect(); return `${e.textContent} ${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)}`; }));
    console.log(`note ${part}: ${lang}, ${width} wide: ${row.join(" | ")}; text in ${await s.page.evaluate(() => document.fonts.check("12px Inter"))}`);
  }
  if (phone) await s.page.screenshot(name("grey-in-panel"));
  await s.closeTools();
  await (await s.button(undo)).click({ force: true });
  await pause(400);
  await s.page.screenshot(name("grey-why"));
  await s.pick(3);
  await s.tools();
  await s.box.click();
  await until(async () => await s.value() === LONG);
  await s.box.evaluate((b: HTMLTextAreaElement, i: number) => { b.setSelectionRange(i, i); }, LONG.indexOf("Clause 28,") + "Clause 28".length);
  await s.page.keyboard.type(zh ? " 改过" : " changed", { delay: 20 });
  await pause(500);
  await s.pick(0);
  await pause(900);
  await s.page.screenshot(name("other-slide-1-before"));
  await (await s.button(undo)).click({ force: true });
  const from = Date.now(), there = await s.seen("Clause 28,");
  console.log(`note ${part}: what was undone could be read after ${Date.now() - from} ms: ${there}`);
  await pause(900);
  await s.page.screenshot(name("other-slide-2-after"));
  await (await s.button(undo)).click({ force: true });
  await s.reads(zh ? "没有可以撤销的修改。" : NOTHING);
  await pause(400);
  await s.page.screenshot(name("undone-to-the-end"));
  await s.close();
  return [];
});

if (process.env.NOTICES) for (const lang of ["zh", "en"] as const) for (const notice of NOTICES) jobs.push(async () => {
  const s = await studio(lang, notice[1]);
  await shown((what, ok, more) => { if (!ok) console.log(`FAIL ${lang} ${what} ${JSON.stringify(more).slice(0, 600)}`); }, s, notice);
  await s.page.screenshot({ path: `${process.env.NOTICES}/${notice[0].replace(/\W+/g, "-")}-${lang}-${size}.png` });
  await s.close();
  return [];
});

let next = 0;
const said: string[][] = [];
await Promise.all(Array.from({ length: 3 }, async () => { while (next < jobs.length) { const i = next++; said[i] = await jobs[i](); } }));
said.flat().forEach((l) => console.log(l));
await browser.close();
stop();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
