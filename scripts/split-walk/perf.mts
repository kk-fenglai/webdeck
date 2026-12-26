// Temporary: what the copy for paper costs a reader on a slow phone, before (/tmp/base) and now.  perf.mts time <40|400|2000|pictures> <4|6> | requests
// Everything in one renderer process, as on a phone with little memory: the page, the page around and the copy share one main thread.
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Browser, Page } from "playwright-core";
import { sheetsOf, wrongOnPaper } from "../verify-fit-free.ts";
import * as now from "../../apps/web/lib/pages/frame.ts";
import { pagePrivacyNote } from "../../apps/web/lib/privacy-note.ts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const V: Record<string, typeof now> = { before: await import("/tmp/main/apps/web/lib/pages/frame.ts"), now };
const [mode, kind = "400", cpu = "4"] = process.argv.slice(2), ONE = ["--disable-features=IsolateSandboxedIframes,IsolateOrigins,site-per-process", "--disable-site-isolation-trials"];
const para = (i: number) => `<p>w${i}; ordered goods leave the factory in time, and every one of them is inspected before that by two people of the customer</p>`;
const html = (kind: string, img = "", head = "") => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${head}<style>body{font:18px/1.6 sans-serif;margin:16px}img{max-width:100%}</style></head><body>${kind === "pictures" ? Array.from({ length: 10 }, (_, i) => `${para(i)}<img ${img} src="/img/${i}.jpg" width="2000" height="1500" style="height:auto">`).join("") + Array.from({ length: 30 }, (_, i) => para(i + 10)).join("") : Array.from({ length: +kind }, (_, i) => para(i)).join("")}</body></html>`;
let source = "", which = "now", hits: string[] = []; const pictures: Buffer[] = [];
const server = createServer((q, r) => {
  const O = `http://127.0.0.1:${(server.address() as { port: number }).port}`, u = q.url!; hits.push(u);
  if (u === "/") return void r.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": V[which].wrapperCsp(O) }).end(V[which].frameWrapper({ title: "x", lang: "en", src: `${O}/doc`, answersUrl: "/a", note: pagePrivacyNote({ lang: "en", email: false }) }));
  if (u === "/doc") return void r.writeHead(200, V[which].pageHeaders(O)).end(V[which].pageDocument(source, () => null, { badges: false }));
  const p = pictures[+(/^\/img\/(\d+)/.exec(u)?.[1] ?? NaN)];
  return void (p ? r.writeHead(200, { "content-type": "image/jpeg", "cache-control": "private, max-age=80000", "x-content-type-options": "nosniff" }).end(p) : r.writeHead(404).end());
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); const O = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
async function draw(b: Browser) { const p = await b.newPage(); for (let i = 0; i < 10; i++) pictures.push(Buffer.from((await p.evaluate((i) => { const c = document.createElement("canvas"); c.width = 2000; c.height = 1500; const x = c.getContext("2d")!; for (let k = 0; k < 60000; k++) { x.fillStyle = `hsl(${(k * 7 + i * 40) % 360} 60% ${30 + (k % 50)}%)`; x.fillRect((k * 7919) % 2000, (k * 104729) % 1500, 14, 14); } return c.toDataURL("image/jpeg", 0.8); }, i)).split(",")[1], "base64")); await p.close(); }
const told = (p: Page) => p.waitForFunction(() => [...document.head.querySelectorAll("style")].some((s) => /^@page.*#wd-unfinished\{display:none\}/.test(s.textContent!)), null, { timeout: 60000, polling: 200 });
const phone = { viewport: { width: 820, height: 1180 }, screen: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const mid = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1], spread = (a: number[]) => `${mid(a)} (${Math.min(...a)}-${Math.max(...a)})`;

if (mode === "time") {
  const first = await pw.chromium.launch({ channel: "chrome" }); if (kind === "pictures") { await draw(first); console.log(`N ten pictures of ${Math.round(pictures[0].length / 1024)} KB`); } console.log(`N Chrome ${first.version()}, CPU ${cpu} times slower, ${kind}`); await first.close(); source = html(kind);
  const all: Record<string, Record<string, number>[]> = { before: [], now: [] }, runs = kind === "2000" ? 3 : 5;
  for (let i = 0; i < runs; i++) for (which of i % 2 ? ["now", "before"] : ["before", "now"]) {
    const b = await pw.chromium.launch({ channel: "chrome", args: ONE }), ctx = await b.newContext(phone), p = await ctx.newPage(), cdp = await ctx.newCDPSession(p);
    // as text: tsx puts a helper into functions with names that the page does not have
    await p.addInitScript(`if(location.pathname==="/doc")addEventListener("load",()=>{const t0=performance.now();window.frames_=[];let last=t0,by=24;performance.mark("wd-load");const f=()=>{const n=performance.now();frames_.push(n-last);last=n;const y=scrollY;scrollBy(0,by);if(scrollY===y)by=-by;if(n-t0<5000)requestAnimationFrame(f)};requestAnimationFrame(f)})`);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: +cpu }); hits = [];
    const file = `${mkdtempSync("/tmp/tr-")}/t.json`; await b.startTracing(p, { path: file, categories: ["disabled-by-default-devtools.timeline", "devtools.timeline", "blink.user_timing", "toplevel"] });
    const t = Date.now(); await p.goto(`${O}/`); const loaded = Date.now(); if (which === "now") await told(p); const ready = Date.now() - loaded; await wait(Math.max(0, 5600 - ready)); await b.stopTracing();
    const frames = await p.frames()[1].evaluate(() => (window as unknown as { frames_: number[] }).frames_);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }); await cdp.send("Performance.enable"); await cdp.send("HeapProfiler.collectGarbage"); const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
    const ev = (JSON.parse(readFileSync(file, "utf8")).traceEvents as { name: string; ph: string; dur?: number; ts: number; pid: number; tid: number; args: { name?: string } }[]), main = new Set(ev.filter((e) => e.name === "thread_name" && e.args.name === "CrRendererMain").map((e) => `${e.pid}.${e.tid}`)), mark = ev.find((e) => e.name === "wd-load");
    const tasks = ev.filter((e) => e.name.endsWith("RunTask") && e.ph === "X" && main.has(`${e.pid}.${e.tid}`)), long = tasks.filter((e) => e.dur! > 50000), after = long.filter((e) => e.ts + e.dur! > mark!.ts), procs = new Set(long.map((e) => e.pid)), top = (a: typeof long) => Math.round(Math.max(0, ...a.map((e) => e.dur!)) / 1000);
    // the same task can be written down by two of the names: count each stretch of time once
    const once = (a: typeof long) => { let sum = 0, end = 0; for (const e of [...a].sort((x, y) => x.ts - y.ts || y.dur! - x.dur!)) { const to = e.ts + e.dur!; if (to > end) { sum += to - Math.max(end, e.ts); end = to; } } return Math.round(sum / 1000); };
    if (i === 0 && which === "now") for (const l of [...after].sort((x, y) => y.dur! - x.dur!).slice(0, 2)) console.log(`N ${kind}, ${cpu}x: a task of ${Math.round(l.dur! / 1000)} ms, in it: ${ev.filter((e) => e.ph === "X" && e.pid === l.pid && e.tid === l.tid && e.ts > l.ts && e.ts + e.dur! <= l.ts + l.dur! && e.dur! > 12000 && !e.name.endsWith("RunTask")).map((e) => `${e.name} ${Math.round(e.dur! / 1000)}`).slice(0, 9).join(", ")}`);
    if (!frames.length) throw new Error('no frames');
    all[which].push({ longest: top(long), "longest after load": top(after), "blocked in all": once(long), "blocked after load": once(after), "longest frame": Math.round(Math.max(...frames)), "frames over 50 ms": frames.filter((x) => x > 50).length, "frames in 5 s": frames.length, "copy ready": which === "now" ? ready : 0, "heap KB": Math.round(m.JSHeapUsedSize / 1024), nodes: m.Nodes, documents: m.Documents, tasks: tasks.length ? 1 : 0, processes: procs.size, requests: hits.length });
    if (which === 'now' && kind !== 'pictures') { const paper = await sheetsOf(await p.pdf({ preferCSSPageSize: true, printBackground: true })); console.log(`N ${kind}, ${cpu}x, paper of run ${i}: ${paper.texts.length} sheets: ${wrongOnPaper({ html: source }, paper).join('; ').slice(0, 200) || 'all there'}`); }
    await b.close(); }
  for (const w of ["before", "now"]) { console.log(`N ${kind}, ${cpu}x, ${w}, ${runs} runs: ${Object.keys(all[w][0]).map((k) => `${k} ${spread(all[w].map((r) => r[k]))}`).join("; ")}`); }
}
if (mode === "requests") {
  { const b = await pw[kind as "firefox"].launch(); await draw(b); await b.close(); }
  const T: Record<string, [string, "chromium" | "firefox" | "webkit", object, object][]> = { chromium: [["Chrome, computer", "chromium", { channel: "chrome" }, { viewport: { width: 1280, height: 720 } }], ["Chrome, tablet", "chromium", { channel: "chrome" }, phone]], firefox: [["Firefox, computer", "firefox", {}, { viewport: { width: 1280, height: 720 } }], ["Firefox that says touch", "firefox", { firefoxUserPrefs: { "ui.primaryPointerCapabilities": 1, "ui.allPointerCapabilities": 1 } }, { viewport: phone.viewport }]], webkit: [["WebKit, computer", "webkit", {}, { viewport: { width: 1280, height: 720 } }], ["WebKit, tablet", "webkit", {}, phone]] };
  for (const [name, type, o, view] of T[kind]) for (const lazy of ["", 'loading="lazy"']) for (which of ["before", "now"]) {
    const b = await pw[type].launch(o); source = html("pictures", lazy); hits = [];
    const p = await b.newPage(view), by = [0, 0]; p.on("request", (r) => { if (r.url().includes("/img/")) by[r.frame().parentFrame()?.parentFrame() ? 1 : 0]++; });
    await p.goto(`${O}/`); if (which === "now") await told(p); await wait(2500); const shown = hits.filter((h) => h.startsWith("/img"));
    console.log(`N ${name}, ${lazy || "plain"}, ${which}: mouse first ${await p.frames()[1].evaluate(`matchMedia("(hover: hover) and (pointer: fine)").matches`)}; the server saw ${shown.length} requests for ${new Set(shown).size} pictures; the page asked for ${by[0]}, the copy for ${by[1]}`); await b.close(); }
}
server.close(); process.exit();
