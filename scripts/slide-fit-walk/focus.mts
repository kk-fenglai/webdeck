// Temporary: does the page around the slides hear how many pages there are, for each way of reaching for print.  focus.mts <chromium|firefox|webkit> [path of a browser]
import * as playwright from "playwright-core";
import { slidesReader } from "../../apps/web/lib/slides/frame.ts";
import { build } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
const b = await playwright[process.argv[2] as "chromium"].launch({ executablePath: process.argv[3] || undefined, args: (process.env.ARGS ?? "").split(" ").filter(Boolean) }), asIs = slidesReader({ html: build(deck([FITS(false)[0], LONG[0][1](false)], false), "light", "en"), lang: "en", title: "x", langs: ["en"], end: "", head: "" });
console.log(b.version());
const swap = (s: string, a: string, b: string) => { if (s.split(a).length !== 2) throw new Error(`not once: ${a}`); return s.replace(a, () => b); };
const READY = `if(!ready){ready=true;tell("webdeck:ready")}`, STATE = "state();\naddEventListener(&quot;webdeck:slidechange&quot;,state);", SAYS = "mode:w.mode},k=";
const again = "if(document.activeElement===f){f.blur();f.focus()}";
const VARIANTS: [string, string][] = [["as it is", asIs],
  ["outside, always", swap(asIs, READY, `if(!ready){ready=true;${again}tell("webdeck:ready")}`)],
  ["inside", swap(asIs, STATE, `if(!document.hasFocus())window.focus();\n${STATE}`)],
  ["outside, when the frame says so", swap(swap(asIs, SAYS, "mode:w.mode,focus:document.hasFocus()},k="), READY, `if(!ready){ready=true;if(d.focus===false)${again}tell("webdeck:ready")}`)]];
for (const [name, html] of VARIANTS) for (const how of ["nothing", "Control at once", "Control after a click", "pointer leaves", "blur"]) for (const others of [0]) {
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
  console.log(`${process.argv[2]} | ${name} | ${how}:`, JSON.stringify(await p.evaluate(() => ({ pages: getComputedStyle(document.documentElement).getPropertyValue("--wd-pages"), slides: getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"), focus: document.hasFocus(), on: document.activeElement?.tagName, keys: (window as any).keys ?? 0 }))), "frame", JSON.stringify(await f.evaluate(() => ({ focus: document.hasFocus(), keys: (window as any).keys ?? 0 }))));
  await p.close(); for (const m of more) await m.close();
}
await b.close();
