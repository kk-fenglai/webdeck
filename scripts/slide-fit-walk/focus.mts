// Temporary: does the page around the slides hear how many pages there are, for each way of reaching for print.  focus.mts <chromium|firefox|webkit> [path of a browser]
import * as playwright from "playwright-core";
import { slidesReader } from "../../apps/web/lib/slides/frame.ts";
import { build } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
const b = await playwright[process.argv[2] as "chromium"].launch({ executablePath: process.argv[3] || undefined, args: (process.env.ARGS ?? "").split(" ").filter(Boolean) }), asIs = slidesReader({ html: build(deck([FITS(false)[0], LONG[0][1](false)], false), "light", "en"), lang: "en", title: "x", langs: ["en"], end: "", head: "" });
console.log(b.version());
let bad = 0; const html = asIs, name = "as in the branch";
for (const how of ["nothing", "Control at once", "Control after a click", "pointer leaves", "blur"]) for (const others of [0]) {
  const more = await Promise.all(Array.from({ length: others }, () => b.newPage())), p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.addInitScript("window.__name = (f) => f; addEventListener('keydown', (e) => { window.keys = (window.keys || 0) + 1; }, true)");
  await p.route(/^https?:/, (r) => (r.request().url().startsWith("http://deck/") ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : r.abort()));
  await p.goto("http://deck/"); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"));
  const f = p.frames()[1];
  if (how !== "Control at once") await p.waitForTimeout(1000);
  if (how === "Control after a click") await p.mouse.click(640, 300);
  if (how === "pointer leaves") { await p.mouse.move(600, 300); await p.mouse.move(600, -5); }
  if (how === "blur") await f.evaluate(() => { window.dispatchEvent(new Event("blur")); });
  if (how.startsWith("Control")) await p.keyboard.press("Control");
  if (how === "Control twice") await p.keyboard.press("Control");
  await p.waitForTimeout(500);
  const heard = (await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-pages"))) !== "";
  // Playwright's pointer does not leave a frame that has a process of its own; a real one does (real.mts)
  if (heard !== (how !== "nothing") && !(process.argv[2] === "chromium" && how === "pointer leaves")) { bad++; console.log("NO  the next one"); }
  console.log(`${process.argv[2]} | ${name} | ${how}:`, JSON.stringify(await p.evaluate(() => ({ pages: getComputedStyle(document.documentElement).getPropertyValue("--wd-pages"), slides: getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"), focus: document.hasFocus(), on: document.activeElement?.tagName, keys: (window as any).keys ?? 0 }))), "frame", JSON.stringify(await f.evaluate(() => ({ focus: document.hasFocus(), keys: (window as any).keys ?? 0 }))));
  await p.close(); for (const m of more) await m.close();
}
await b.close(); process.exit(bad ? 1 : 0);
