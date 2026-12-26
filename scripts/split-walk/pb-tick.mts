// Temporary: what a ticked "Background graphics" does, by browser and by what holds the slides. One thing changed at a time.  pb-tick.mts pdf|click
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { SLIDES } from "./ink.mts";
import { build } from "./lib.mts";
import { data } from "./decks.mts";
import { EXACT, ink, paper, publicPage, sheets } from "./pb.mts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const inner = (line = "") => `<!doctype html><html><head>${line}<style>html,body{margin:0}div{height:600px;background:#102a80}</style></head><body><div></div></body></html>`, esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
const framed = (attr: string, line = "") => `<!doctype html><html><body style="margin:0"><iframe ${attr} style="border:0;width:100%;height:620px" srcdoc="${esc(inner(line))}"></iframe></body></html>`;
const MD = SLIDES.filter((s) => s.kind === "cover").slice(0, 3).map((s) => s.md).join("\n\n---\n\n"), box = 'sandbox="allow-scripts allow-popups"';
const CASES: Record<string, string> = { "a plain page": inner(), "a frame, no sandbox": framed(""), "a frame, sandbox": framed(box), "a frame, sandbox, with the line": framed(box, EXACT), "a frame, sandbox allow-same-origin": framed('sandbox="allow-scripts allow-same-origin"'), "slides by themselves": build(MD, "signal", "en", data), "the public page": publicPage(MD, "signal"), "the public page, with the line": publicPage(MD, "signal", "slides") };
const go = async (ctx: { newPage: (o?: never) => Promise<import("playwright-core").Page> }, html: string) => { const page = await ctx.newPage(); await page.addInitScript("window.__name = (f) => f"); await page.route("**/*", (r) => (r.request().url().startsWith("http://deck/") ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : r.abort())); await page.goto("http://deck/"); await page.waitForTimeout(1200); return page; };
const ISO = "--enable-features=IsolateSandboxedIframes", NOISO = "--disable-features=IsolateSandboxedIframes";
if (process.argv[2] === "pdf") {
  for (const [name, o] of Object.entries({ "Chromium, headless shell": {}, "Chromium, headless shell, sandboxed frames kept in the same process": { args: [NOISO] }, "Chromium, full, headless": { channel: "chromium" }, "Chrome, headless": { channel: "chrome" }, "Chrome, headless, sandboxed frames kept in the same process": { channel: "chrome", args: [NOISO] }, "Chrome, headless, sandboxed frames in their own process": { channel: "chrome", args: [ISO] } })) {
    let b; try { b = await pw.chromium.launch(o); } catch (e) { console.log(`✗ ${name}: ${String(e).slice(0, 120)}`); continue; }
    for (const [k, html] of Object.entries(CASES)) { const p = await go(b as never, html), take = async (on: boolean) => ink(sheets(await paper(p, on), "p", 48)).toFixed(1); console.log(`N ${name} ${b.version()} | ${k} | unticked ${await take(false)} % | ticked ${await take(true)} %`); await p.close(); }
    await b.close();
  }
} else {
  const shot = (n: string) => { const f = `/tmp/shots/tick-${n.replace(/[^a-z]+/gi, "-")}.png`; execFileSync("import", ["-window", "root", f]); const ppm = `${mkdtempSync("/tmp/t-")}/a.ppm`; execFileSync("convert", [f, "-crop", "600x650+250+90", "+repage", ppm]); const b = readFileSync(ppm).subarray(15); let s = 0; for (const v of b) s += 255 - v; return ((100 * s) / b.length / 255).toFixed(1); };
  for (const [name, args] of [["as customers have it", []], ["sandboxed frames kept in the same process", [NOISO]]] as [string, string[]][]) for (const [k, html] of Object.entries(CASES)) {
    if (args.length && !/sandbox$|the public page$/.test(k)) continue;
    const ctx = await pw.chromium.launchPersistentContext(mkdtempSync("/tmp/ui-"), { headless: false, channel: "chrome", viewport: null, args: ["--remote-debugging-port=9333", "--window-size=1500,950", "--window-position=0,0", ...args], ignoreDefaultArgs: ["--disable-component-extensions-with-background-pages"] });
    const page = await go(ctx as never, html); await Promise.race([page.evaluate(() => { setTimeout(() => print(), 0); }), wait(1500)]); await wait(3000);
    const ui = ((await (await fetch("http://127.0.0.1:9333/json/list")).json()) as { url: string; webSocketDebuggerUrl: string }[]).find((x) => x.url.startsWith("chrome://print"));
    if (!ui) { console.log(`✗ ${k}: no dialog`); await Promise.race([ctx.close(), wait(3000)]); continue; }
    const ws = new WebSocket(ui.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r)); let id = 0;
    const run = (expression: string) => new Promise<unknown>((r) => { const n = ++id; ws.addEventListener("message", (e: MessageEvent) => { const m = JSON.parse(e.data); if (m.id === n) r(m.result?.result?.value); }); ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression, returnByValue: true } })); });
    const deep = `const all=(r,s)=>{const o=[...r.querySelectorAll(s)];for(const e of r.querySelectorAll('*'))if(e.shadowRoot)o.push(...all(e.shadowRoot,s));return o};`, state = () => run(`(()=>{${deep}return String(all(document,'#cssBackground')[0]?.checked)})()`);
    const s0 = await state(), a = shot(`${name} ${k} opened`); await run(`(()=>{${deep}all(document,'#cssBackground')[0]?.click()})()`); await wait(4000); const s1 = await state(), b = shot(`${name} ${k} clicked`);
    console.log(`N Chrome's dialog, ${name} | ${k} | ticked ${s0}: preview ${a} % ink | ticked ${s1}: preview ${b} % ink`);
    ws.close(); await Promise.race([ctx.close(), wait(3000)]);
  }
}
process.exit(0);
