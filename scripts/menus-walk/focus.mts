// Temporary: what the page around hears when the focus moves, into a frame too.   focus.mts chromium | firefox | webkit
import { createRequire } from "node:module";
/* eslint-disable @typescript-eslint/no-explicit-any */
const who = process.argv[2], TAB = who === "webkit" ? "Alt+Tab" : "Tab", BACK = who === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab";
const browser = await createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core")[who].launch();
const inner = "<!doctype html><body><h1>Inside</h1><a href=#x>link</a><p>words</p>";
const FRAMES = { "with a link": `srcdoc="${inner}"`, "sandboxed": `sandbox="allow-scripts" srcdoc="${inner}"`, "same origin": `sandbox="allow-same-origin" srcdoc="${inner}"`, "nothing to focus": `sandbox="" srcdoc="<p>words</p>"` };
for (const [kind, frame] of Object.entries(FRAMES)) {
  const page = await browser.newPage();
  await page.setContent(`<body><input id=before><div id=box><button id=menu>Menu</button><div id=pad style="padding:20px">words</div><button id=item>Item</button><button id=last onclick="this.disabled=true">Last</button></div><iframe ${frame} width=300 height=200></iframe><button id=after>After</button>`);
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const w = window as any, name = (n: any) => (n === window ? "window" : n === document ? "document" : n ? n.id || n.tagName : "null");
    w.log = [];
    const say = (e: any) => { const i = w.log.push("") - 1, now = name(document.activeElement); w.log[i] = `${e.type}@${name(e.target)}>${name(e.relatedTarget)} active=${now}`; setTimeout(() => { w.log[i] += `/${name(document.activeElement)}`; }); };
    for (const t of ["focusin", "focusout"]) document.addEventListener(t, say, true);
    for (const t of ["blur", "focus"]) window.addEventListener(t, (e) => { if (e.target === window) say(e); });
  });
  const did = async (what: string, run: () => Promise<any>) => { await page.evaluate(() => { (window as any).log = []; }); await run(); await page.waitForTimeout(250); console.log(`FOCUS ${who} | ${kind} | ${what} | ${(await page.evaluate(() => (window as any).log.join("; "))) || "nothing"} | now ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}`); };
  const box = await page.locator("iframe").boundingBox();
  await did("mouse on the menu's button", () => page.locator("#menu").click());
  await did("mouse on plain words in the menu", () => page.locator("#pad").click());
  await page.locator("#last").focus();
  await did("Tab from the last item into the frame", () => page.keyboard.press(TAB));
  await did("Tab on", () => page.keyboard.press(TAB));
  await page.locator("#after").focus();
  await did("Shift+Tab from after the frame", () => page.keyboard.press(BACK));
  await did("Shift+Tab on", () => page.keyboard.press(BACK));
  await page.locator("#item").focus();
  await did("Tab inside the menu", () => page.keyboard.press(TAB));
  await did("mouse in the frame", () => page.mouse.click(box!.x + 150, box!.y + 150));
  await page.locator("#item").focus();
  await did("script focuses the frame", () => page.evaluate(() => document.querySelector("iframe")!.focus()));
  await page.locator("#last").focus();
  await did("the focused button goes grey", () => page.keyboard.press("Enter"));
  await page.close();
}
await browser.close();
