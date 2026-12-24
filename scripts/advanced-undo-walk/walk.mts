// Temporary: undo in the studio's Advanced box, in real browsers. Chromium and Firefox keep the box's own undo and must never be stood in for.
// LOSE=1 makes a browser forget its undo when the preview loads, as WebKit does, for a machine without WebKit.
//   walk.mts chromium | firefox | webkit desktop | phone <folder build.mjs wrote>
import { appendFileSync } from "node:fs";
import { DECK } from "./deck";
import { launch, serve, type Engine } from "./serve.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const [engine, size, built] = process.argv.slice(2) as [Engine, "desktop" | "phone", string];
const part = `${engine}-${size}`, phone = size === "phone";
const SLIDES = DECK.trim().split("\n\n---\n\n");
const deck = (first: string) => `${[first, ...SLIDES.slice(1)].join("\n\n---\n\n")}\n`;
const PASTE = "## Pasted one\n\nalpha\n\n---\n\n## Pasted two\n\nbeta";
const pasted = deck(PASTE);
const OTHER = "# Kitchens\n\nOther words";
const UNDO = "ControlOrMeta+z", REDO = "ControlOrMeta+Shift+z";

/** Takes down every undo and redo key in the box: what the browser said it could, whether the studio took the key, and whether the text changed. */
const WATCH = `window.keys = []; window.loads = 0;
document.addEventListener("load", (e) => { if (e.target.tagName === "IFRAME") window.loads++; }, true);
const set = Element.prototype.setAttribute, late = new Map();
Element.prototype.setAttribute = function (name, value) { if (window.held && this.tagName === "IFRAME" && name.toLowerCase() === "srcdoc") late.set(this, value); else set.call(this, name, value); };
window.hold = () => { window.held = true; };
window.release = () => { window.held = false; late.forEach((value, frame) => set.call(frame, "srcdoc", value)); late.clear(); };
const isBox = (e) => e.target.matches?.("aside textarea[aria-label^=Slide]");
const way = (e) => (e.metaKey || e.ctrlKey) && /^[zy]$/i.test(e.key) ? (e.shiftKey || /y/i.test(e.key) ? "redo" : "undo") : null;
${process.env.LOSE ? `let back = 0, forth = 0;
addEventListener("input", (e) => { if (!isBox(e)) return; if (e.inputType === "historyUndo") { back--; forth++; } else if (e.inputType === "historyRedo") { back++; forth--; } else { back++; forth = 0; } }, true);
document.addEventListener("load", (e) => { if (e.target.tagName === "IFRAME") back = forth = 0; }, true);
const can = Document.prototype.queryCommandEnabled;
Document.prototype.queryCommandEnabled = function (c) { return can.call(this, c) && (c === "undo" ? back : forth) > 0; };
` : ""}
let could = null, was = "";
addEventListener("keydown", (e) => { const w = way(e); if (w && isBox(e)) { could = document.queryCommandEnabled(w); was = e.target.value; } }, true);
addEventListener("keydown", (e) => { const w = way(e), t = e.target; if (!w || !isBox(e)) return; const key = { way: w, could, ours: e.defaultPrevented }, before = was; ${process.env.LOSE ? "if (!could) e.preventDefault();" : ""} window.keys.push(key); setTimeout(() => { key.changed = t.value !== before; }, 30); });`;
type Key = { way: string; could: boolean; ours: boolean; changed: boolean };
const forgets = engine === "webkit" || !!process.env.LOSE;

let expected = 0, ran = 0, passed = 0;
type Check = (what: string, ok: boolean, more?: unknown) => void;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => Promise<boolean>, ms = 6000) => { for (const end = Date.now() + ms; ;) { if (await ok()) return true; if (Date.now() >= end) return false; await pause(60); } };
/** The studios of one browser share its clipboard, so they copy and paste one after another. */
let clipboard: Promise<unknown> = Promise.resolve();
const alone = <T,>(run: () => Promise<T>): Promise<T> => { const mine = clipboard.then(run); clipboard = mine.catch(() => {}); return mine; };
const browser = await launch(engine);
const { site, stop } = await serve(built, {});

async function studio() {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, ...(phone ? { hasTouch: true, deviceScaleFactor: 2, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}) });
  await context.addInitScript(WATCH);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (e: unknown) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${site}/studio?tab=text`);
  const box = page.locator('aside textarea[aria-label^="Slide"]'), frame = page.frameLocator('iframe[title="preview"]');
  const inFrame = (code: string) => page.evaluate((c: string) => { const w = document.querySelector<HTMLIFrameElement>('iframe[title="preview"]')?.contentWindow as any; return w?.document.body ? new Function("w", "d", `return ${c}`)(w, w.document) : null; }, code);
  await until(async () => await inFrame("w.webdeck?.total") === 3);
  const tools = async () => { if (!await box.isVisible()) await page.getByRole("button", { name: "Tools", exact: true }).click(); await box.waitFor(); };
  const all = async () => { await box.click(); await page.keyboard.press("ControlOrMeta+a"); };
  const it = {
    page, box, frame, inFrame, errors, tools, all,
    value: () => box.inputValue() as Promise<string>,
    saved: () => page.evaluate(() => window.saves.at(-1)?.text ?? null) as Promise<string | null>,
    shows: (words: string, yes = true) => until(async () => ((await inFrame("d.body.innerText")) as string ?? "").includes(words) === yes),
    /** Copies `text` in a field of its own and pastes it over the box with the keys. */
    paste: (text: string) => alone(async () => {
      await page.evaluate((s: string) => { const f = document.createElement("textarea"); f.id = "copy"; f.style.cssText = "position:fixed;top:0;left:0;z-index:999"; f.value = s; document.body.append(f); f.focus(); f.select(); }, text);
      await page.keyboard.press("ControlOrMeta+c");
      await page.evaluate(() => document.getElementById("copy")!.remove());
      await all();
      await page.keyboard.press("ControlOrMeta+v");
      if (!await until(async () => await box.inputValue() === text, 2000)) throw new Error(`the paste did not get in: ${JSON.stringify(await box.inputValue())}`);
    }),
    /** Presses `key` until the box says `text`, at most `most` times; gives the number of presses, or 0 when it never does. */
    press: async (key: string, text: string, most = 40, between = 50) => { for (let i = 1; i <= most; i++) { await page.keyboard.press(key); await pause(between); if (await box.inputValue() === text) return i; } return 0; },
    keys: () => page.evaluate(() => (window as any).keys) as Promise<Key[]>,
    caret: () => page.evaluate(() => { const b = document.activeElement as HTMLTextAreaElement; return b.matches("aside textarea") ? [b.selectionStart, b.selectionEnd] : null; }) as Promise<number[] | null>,
    outside: () => (phone ? page.locator("aside textarea[aria-label^=Slide] ~ p") : page.locator("header h1")).click(),
    shot: async (name: string) => { const data: Buffer = await page.screenshot({ type: "jpeg", quality: 45 }); if (process.env.SHOTS) appendFileSync(`${process.env.SHOTS}.${part}`, data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${part}-${name} ${i} ${d}\n`).join("")); },
    close: () => context.close(),
  };
  await tools();
  return it;
}
type Studio = Awaited<ReturnType<typeof studio>>;

const jobs: (() => Promise<string[]>)[] = [];
/** `checks` parts of the walk in a studio of their own; one that breaks off leaves its checks not run, which the count at the end shows. */
// WebKit can say "can undo" of words changed in the preview, and then nothing changes. Where that can be, the step itself checks what the person sees.
const step = (name: string, checks: number, run: (check: Check, s: Studio) => Promise<void>, stale = false) => jobs.push(async () => {
  const common = stale && engine === "webkit" ? 2 : 3;
  expected += checks + common;
  const said: string[] = [];
  let mine = 0;
  const check: Check = (what, ok, more = "") => { mine++; ran++; if (ok) passed++; said.push(`${ok ? "ok  " : "FAIL"} ${part}: ${name}: ${what}${ok ? "" : ` ${JSON.stringify(more)?.slice(0, 700)}`}`); };
  let s: Studio | null = null;
  try { s = await studio(); await run(check, s); await pause(50);
    const keys = await s.keys();
    check("no error on the page", !s.errors.length, s.errors);
    if (common === 3) check("the browser took back something each time it said it could, and nothing when it said it could not", keys.every((k) => k.ours || k.could === k.changed), keys);
    check(forgets ? "the studio stood in only where the browser could not" : "the studio never stood in for the browser", keys.every((k) => !k.ours || (forgets && !k.could)), keys);
    said.push(`note ${part}: ${name}: undo and redo keys in the box ${keys.length}, stood in for ${keys.filter((k) => k.ours).length}`); } catch (e) {
    said.push(`FAIL ${part}: ${name} broke off ${String((e as Error).stack ?? e).slice(0, 600)}`);
    await s?.shot(`broke-${name.replace(/\W+/g, "-")}`).catch(() => {});
  }
  if (mine !== checks + common) said.push(`FAIL ${part}: ${name}: ${checks + common} checks expected, ${mine} ran`);
  await s?.close().catch((e) => said.push(`note ${part}: ${name}: did not close: ${String(e).slice(0, 200)}`));
  return said;
});

step("a whole text pasted", forgets ? 9 : 10, async (check, s) => {
  await s.paste(PASTE);
  check("the preview shows it, as two slides", await s.shows("beta") && await s.inFrame("w.webdeck.total") === 4);
  await pause(300);
  await s.shot("pasted");
  check("one undo takes it back whole", await s.press(UNDO, SLIDES[0], 1) === 1, await s.value());
  check("the preview and the saved text follow", await s.shows("First words") && await s.shows("beta", false) && await until(async () => await s.saved() === DECK), await s.saved());
  await s.shot("undone");
  const at = await s.caret();
  check("the caret is still in the box, inside the text", !!at && at[0] <= SLIDES[0].length, at);
  if (forgets) check("the studio did that", (await s.keys()).some((k) => k.ours && k.changed), await s.keys());
  await pause(500);
  await s.page.keyboard.press(UNDO);
  await pause(100);
  check("another undo changes nothing", await s.value() === SLIDES[0], await s.value());
  check("one redo brings it back", await s.press(REDO, PASTE, 1) === 1, await s.value());
  check("and the preview and the saved text again", await s.shows("beta") && await until(async () => await s.saved() === pasted), await s.saved());
  check("another redo changes nothing", (await s.page.keyboard.press(REDO), await pause(100), await s.value()) === PASTE, await s.value());
  if (forgets) return;
  await s.page.evaluate(() => document.execCommand("undo"));
  await pause(100);
  check("the caret is still there", !!await s.caret());
  check("the browser's undo command, as in its menu, does the same", await s.value() === SLIDES[0], await s.value());
});

step("words typed without a stop", 2, async (check, s) => {
  await s.all();
  await s.page.keyboard.type("# Typed words", { delay: 25 });
  const back = await s.press(UNDO, SLIDES[0]);
  check("undo goes back to the text before", back > 0, await s.value());
  check("redo goes forward to all of it", await s.press(REDO, "# Typed words") > 0, await s.value());
});

step("words typed, with the preview updated in between", 4, async (check, s) => {
  await s.all();
  await s.page.keyboard.type("# Alpha", { delay: 25 });
  const one = await s.shows("Alpha");
  await s.page.keyboard.type("\n\nBravo", { delay: 25 });
  const two = await s.shows("Bravo");
  await s.page.keyboard.type("\n\nCharlie", { delay: 25 });
  check("the preview showed each", one && two && await s.shows("Charlie"));
  const full = "# Alpha\n\nBravo\n\nCharlie";
  check("undo goes back through all three", await s.press(UNDO, SLIDES[0], 40, 400) > 0, await s.value());
  check("redo goes forward through all three", await s.press(REDO, full, 40, 400) > 0, await s.value());
  check("the preview and the saved text are the ones in the box", await s.shows("Charlie") && await until(async () => await s.saved() === deck(full)), await s.saved());
});

step("typing after an undo", 3, async (check, s) => {
  await s.paste(PASTE);
  await s.shows("beta");
  await s.press(UNDO, SLIDES[0], 1);
  await s.page.keyboard.press("ControlOrMeta+a");
  await s.page.keyboard.type("Zulu", { delay: 25 });
  await s.shows("Zulu");
  await s.page.keyboard.press(REDO);
  await pause(100);
  check("there is nothing to redo any more", await s.value() === "Zulu", await s.value());
  check("undo goes back to the text before both", await s.press(UNDO, SLIDES[0]) > 0, await s.value());
  check("and nothing pasted is left in the saved text", await until(async () => await s.saved() === DECK), await s.saved());
});

/** Chromium's own undo puts texts together once the box was changed from outside. That is so without this branch too, and is not judged here. */
const mixes = engine === "chromium" && !process.env.LOSE;
step("undo outside the box", mixes ? 3 : 5, async (check, s) => {
  await s.paste(OTHER);
  await s.shows("Other");
  await s.outside();
  await s.page.keyboard.press(UNDO);
  check("takes the paste back, in the box, the preview and the saved text", await until(async () => await s.value() === SLIDES[0]) && await s.shows("Other", false) && await until(async () => await s.saved() === DECK), [await s.value(), await s.saved()]);
  await s.page.keyboard.press(REDO);
  check("redo brings it back", await until(async () => await s.saved() === deck(OTHER)), await s.saved());
  await s.page.keyboard.press(UNDO);
  await until(async () => await s.saved() === DECK);
  await s.box.click();
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) { await s.page.keyboard.press(UNDO); await pause(120); seen.push(await s.value()); }
  if (mixes) console.log(`note ${part}: after an undo outside, undo back in the box gave ${JSON.stringify(seen.at(-1))}`); else check("undo back in the box makes no text that never was", seen.every((v) => [SLIDES[0], OTHER].includes(v)), seen);
  await s.outside();
  await pause(1200);
  const text = await s.saved();
  if (!mixes) check("nor in the saved text", text === DECK || text === deck(OTHER), text);
  check("the other slides are as they were", !!text?.endsWith(deck("").trimStart()), text);
});

const words = (s: Studio, text: string) => s.frame.locator("[data-wd-at]", { hasText: text }).first();
const closeTools = async (s: Studio) => { if (phone) { await s.page.keyboard.press("Escape"); await s.box.waitFor({ state: "hidden" }); } };
step("words changed in the preview", 5, async (check, s) => {
  await s.all();
  await s.page.keyboard.type("# Kitchens\n\nBoxed", { delay: 25 });
  await s.shows("Boxed");
  await pause(1100);
  await closeTools(s);
  await words(s, "Boxed").click();
  await s.page.keyboard.press("End");
  await s.page.keyboard.type(" pine", { delay: 40 });
  const both = deck("# Kitchens\n\nBoxed pine");
  check("after the box updated it, they are typed once and saved", await until(async () => await s.saved() === both), await s.saved());
  check("and the caret stays in them", await s.inFrame("!!d.activeElement && d.activeElement.isContentEditable") === true);
  await s.page.keyboard.press(UNDO);
  check("one undo there is one step", await until(async () => await s.saved() === both.replace(" pine", "")), await s.saved());
  await s.tools();
  await s.paste("# Kitchens\n\nBoxed again");
  await s.shows("again");
  await s.press(UNDO, "# Kitchens\n\nBoxed", 1);
  check("the box's undo afterwards takes back what was done in the box only", await s.value() === "# Kitchens\n\nBoxed", await s.value());
  check("and the preview shows that", await s.shows("again", false) && await s.shows("Boxed"));
});

step("the single slide", 2, async (check, s) => {
  await closeTools(s);
  const one = s.page.getByRole("group", { name: "Preview mode" }).getByRole("button", { name: "Slides", exact: true });
  await one.click();
  await until(async () => await s.inFrame("w.webdeck?.mode") === "present");
  await s.tools();
  await s.paste("# Kitchens\n\nSolo");
  check("shows what was pasted, alone", await s.shows("Solo") && await s.inFrame("w.webdeck.mode") === "present" && await s.inFrame("d.querySelectorAll('.wd-active').length") === 1);
  await s.shot("single");
  check("one undo takes it back", await s.press(UNDO, SLIDES[0], 1) === 1, await s.value());
});

step("an undo of the browser's own, then the preview loads", 4, async (check, s) => {
  await s.paste("# One");
  await s.shows("One");
  await pause(1300);
  await s.page.keyboard.press("End");
  // at once, before the preview can load: in WebKit a key would come too late
  const own = await s.page.evaluate(async () => {
    document.execCommand("insertText", false, "!");
    await new Promise<void>((r) => queueMicrotask(r));
    const box = document.activeElement as HTMLTextAreaElement, typed = box.value, could = document.queryCommandEnabled("undo");
    document.execCommand("undo");
    return [typed, could, box.value];
  });
  check("the browser did that itself", JSON.stringify(own) === JSON.stringify(["# One!", true, "# One"]), own);
  await pause(1300);
  const seen = [await s.value()];
  for (let i = 0; i < 4; i++) { await s.page.keyboard.press(UNDO); await pause(500); seen.push(await s.value()); }
  const line = [SLIDES[0], "# One"];
  check("the first takes back the letter", seen[0] === "# One", seen);
  check("the next goes on to the text before, and none goes forward again", seen.slice(1).every((v) => v === SLIDES[0]), seen);
  const on: string[] = [];
  for (let i = 0; i < 4; i++) { await s.page.keyboard.press(REDO); await pause(500); on.push(await s.value()); }
  check("redo goes forward step by step, to the letter", on[0] === line[1] && on.slice(1).every((v) => v === "# One!"), on);
});

/** What the person sees and what is kept of the first slide, and what the browser says. */
const state = async (s: Studio) => ({
  box: await s.value(), preview: await s.inFrame("d.querySelector('h1,h2')?.parentElement.innerText.trim().replace(/\\s*\\n\\s*/g, ' / ')") as string | null, saved: (await s.saved())?.split("\n\n---\n\n")[0] ?? null,
  can: await s.page.evaluate(() => ["undo", "redo"].filter((c) => document.queryCommandEnabled(c)).join("+")), loads: await s.page.evaluate(() => (window as any).loads as number),
});
const addToTitle = async (s: Studio) => { await closeTools(s); await words(s, "Kitchens").click(); await s.page.keyboard.press("End"); await s.page.keyboard.type(" too", { delay: 40 }); };

step("a change made elsewhere after the box's", mixes ? 2 : 5, async (check, s) => {
  await s.paste("# Kitchens\n\nBoxed");
  await s.shows("Boxed");
  await pause(1300);
  await addToTitle(s);
  const changed = "# Kitchens too\n\nBoxed";
  await until(async () => await s.saved() === deck(changed));
  await s.tools();
  await s.box.click();
  const before = await state(s);
  await s.page.keyboard.press(UNDO);
  await pause(1300);
  const after = await state(s);
  console.log(`note ${part}: after a change in the preview, undo in the box: ${JSON.stringify(before)} > ${JSON.stringify(after)}`);
  check("the studio leaves the key to the browser", (await s.keys()).every((k) => !k.ours), await s.keys());
  check("the other slides are as they were", await s.inFrame("w.webdeck.total") === 3);
  if (mixes) return;
  check("undo in the box changes nothing in the box, the preview or the saved text", before.box === changed && ["box", "preview", "saved"].every((k) => before[k as "box"] === after[k as "box"]), [before, after]);
  await s.outside();
  await s.page.keyboard.press(UNDO);
  check("undo outside the box takes back the words changed in the preview", await until(async () => await s.saved() === deck("# Kitchens\n\nBoxed")), await s.saved());
  check("in the box and the preview too", await until(async () => { const now = await state(s); return now.box === "# Kitchens\n\nBoxed" && now.preview === before.preview?.replace(" too", ""); }), await state(s));
}, true);

for (const how of ["the preview held back", "as fast as the keys go", "the preview loaded"] as const) step(`words changed in the preview, then a paste, ${how}`, 5, async (check, s) => {
  const quick = how === "as fast as the keys go", held = how === "the preview held back", before = "# Kitchens too\n\nFirst words", text = "# Pasted\n\nalpha";
  await addToTitle(s);
  await s.tools();
  check("the box has the words changed in the preview", await until(async () => await s.value() === before), await s.value());
  if (held) await s.page.evaluate(() => (window as any).hold());
  await s.paste(text);
  if (how === "the preview loaded") await s.shows("alpha");
  if (!quick) await pause(1300);
  const seen = [["paste", await state(s)]] as [string, Awaited<ReturnType<typeof state>>][];
  for (const [name, key] of [["undo", UNDO], ["undo", UNDO], ["redo", REDO], ["redo", REDO]]) {
    await s.page.keyboard.press(key);
    await pause(quick && name === "undo" ? 20 : 1300);
    seen.push([name, await state(s)]);
  }
  const keys = await s.keys();
  seen.forEach(([name, at], i) => console.log(`note ${part}: words changed in the preview, then a paste, ${how}: ${i} ${name} ${JSON.stringify(at)}${i ? ` ${JSON.stringify(keys[i - 1])}` : ""}`));
  check("the first undo takes back the paste, and only that", seen[1][1].box === before, seen[1]);
  check("the second takes no words away and makes none up", seen[2][1].box === before, seen[2]);
  check("redo brings the paste back, at the second press at the latest", seen[4][1].box === text, seen);
  if (held) await s.page.evaluate(() => (window as any).release());
  check("the preview and the saved text are the ones in the box", await s.shows("alpha") && await until(async () => await s.saved() === deck(text)), await state(s));
}, true);

let next = 0;
const said: string[][] = [];
await Promise.all(Array.from({ length: 3 }, async () => { while (next < jobs.length) { const i = next++; said[i] = await jobs[i](); } }));
said.flat().forEach((l) => console.log(l));
await browser.close();
stop();
console.log(`checks (${part}): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
