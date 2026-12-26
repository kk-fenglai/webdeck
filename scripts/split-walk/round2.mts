// Temporary: the reviewer's cases, printed by main (/tmp/main), by the code that was refused (/tmp/base) and now. Nothing here looks into our own code.  round2.mts pdf | dialog <chrome|firefox> | idle <chrome|firefox|webkit>
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"; import { createRequire } from "node:module"; import { createServer } from "node:http"; import { execFileSync } from "node:child_process";
import type { Page } from "playwright-core"; import * as now from "../../apps/web/lib/pages/frame.ts"; import { sheetsOf } from "../verify-fit-free.ts"; import { pagePrivacyNote } from "../../apps/web/lib/privacy-note.ts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), [mode, engine = "chrome"] = process.argv.slice(2);
const V: Record<string, typeof now> = { main: await import("/tmp/main/apps/web/lib/pages/frame.ts"), refused: await import("/tmp/base/apps/web/lib/pages/frame.ts"), now }; mkdirSync("/tmp/shots", { recursive: true });
const ps = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `<p>MARK${String(from + i).padStart(3, "0")}Z This is one whole sentence of the offer that both sides have read.</p>`).join(""), doc = (b: string, css = "") => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:18px/1.6 sans-serif}${css}</style></head><body>${b}</body></html>`;
const wide = (px: number, n: number) => doc(`<table style="width:${px}px;table-layout:fixed"><tr>${Array.from({ length: n }, (_, i) => `<td>MARK${String(i).padStart(3, "0")}Z</td>`).join("")}</tr></table>`), six = doc(Array.from({ length: 6 }, (_, i) => ps(5, i * 5) + `<img alt="ALT${i}" src="/img/${i}">`).join(""));
const TOUCH = { hasTouch: true, isMobile: false, viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36" }, TABLET = { hasTouch: true, isMobile: true, viewport: { width: 800, height: 1280 }, screen: { width: 800, height: 1280 }, userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36" };
const CLOCK = doc(`<p>It is <b id="c">12:00:00</b></p>${ps(60)}<script>var n=0;setInterval(function(){c.textContent="12:"+(10+n++)},1000)</script>`);
type Case = { html: string; marks: number; pics?: number; device?: object; before?: (p: Page) => Promise<unknown>; has?: string; /** The line has to be there, must not, or either. */ line: boolean; whole: boolean };
const settle = (ms: number) => () => wait(ms);
const CASES: Record<string, Case> = {
  "50 parts that come 2.6 s after loading, printed at 3.6 s": { html: doc(`<p>INITIAL</p><script>setTimeout(function(){document.body.innerHTML=${JSON.stringify(ps(50))}},2600)</script>`), marks: 50, before: settle(3600), line: false, whole: true },
  "typed and printed at once": { html: doc(`<input id="field">${ps(35)}`), marks: 35, has: "NEWVALUE", before: async (p) => { await wait(2000); await p.frames()[1].locator("#field").fill("NEWVALUE"); }, line: true, whole: false },
  "typed and printed after 1.5 s": { html: doc(`<input id="field">${ps(35)}`), marks: 35, has: "NEWVALUE", before: async (p) => { await wait(2000); await p.frames()[1].locator("#field").fill("NEWVALUE"); await wait(1500); }, line: false, whole: true },
  "printed as soon as it has loaded": { html: doc(ps(100) + `<img src="/slow" width="1" height="1">`), marks: 100, line: true, whole: false },
  "six pictures on a tablet": { html: six, marks: 30, pics: 6, device: TABLET, before: settle(3000), line: false, whole: true },
  "six pictures on a computer used with a finger": { html: six, marks: 30, pics: 6, device: TOUCH, before: settle(3000), line: false, whole: true },
  "a table of 4000 pixels": { html: wide(4000, 20), marks: 20, before: settle(2000), line: false, whole: true },
  "a table of 8000 pixels": { html: wide(8000, 40), marks: 40, before: settle(2000), line: false, whole: true },
  "a table of 20000 pixels": { html: wide(20000, 100), marks: 100, before: settle(2000), line: false, whole: true },
  "a clock": { html: CLOCK, marks: 60, before: settle(6000), line: false, whole: true },
  "a picture that never answers, after 13 s": { html: doc(ps(60) + `<img src="/never">`), marks: 60, before: settle(13000), line: false, whole: true },
  "a broken picture": { html: doc(ps(60) + `<img src="/broken">`), marks: 60, before: settle(2500), line: false, whole: true },
  "a short page": { html: doc(ps(2)), marks: 2, before: settle(2000), line: false, whole: true },
};
let source = "", which = "now", hits: string[] = [];
const server = createServer((q, r) => { const O = `http://localhost:${(server.address() as { port: number }).port}`, u = q.url!, v = V[which]; hits.push(u);
  if (u === "/") r.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": v.wrapperCsp(O) }).end(v.frameWrapper({ title: "x", lang: "en", src: `${O}/doc`, answersUrl: "/a", note: pagePrivacyNote({ lang: "en", email: false }) }));
  else if (u === "/doc") r.writeHead(200, v.pageHeaders(O)).end(v.pageDocument(source, () => null, { badges: false }));
  else if (u.startsWith("/img") || u === "/slow") setTimeout(() => r.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "private, max-age=9999" }).end(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#7fb3d5"/><text x="20" y="100" font-size="30">${u === "/slow" ? "" : `IMAGE${u.slice(5)}Z`}</text></svg>`), u === "/slow" ? 4000 : 30);
  else if (u !== "/never") r.writeHead(404).end(); });
await new Promise<void>((r) => server.listen(0, r)); const O = `http://localhost:${(server.address() as { port: number }).port}`;
const LINE = "Thiscopyisincomplete.Pleasewaitafewsecondsandprintagain.";
async function read(pdf: Uint8Array) { const t = (await sheetsOf(pdf, { margin: -1 })).texts, all = t.join(""); return { sheets: t.length, all, marks: new Set([...all.matchAll(/MARK(\d+)Z/g)].map((m) => m[1])), pics: new Set(all.match(/IMAGE\dZ/g) ?? []).size, line: all.includes(LINE) }; }
let bad = 0;
if (mode === "pdf" || mode === "dialog") for (const [name, c] of Object.entries(CASES)) {
  if (engine === "firefox" && c.device) continue;
  const lost: Record<string, string[]> = {};
  for (which of ["main", "refused", "now"]) { source = c.html; hits = [];
    let pdf: Uint8Array | null = null, close: () => Promise<unknown>;
    if (mode === "pdf") { const b = await pw.chromium.launch({ channel: "chrome" }), p = await b.newPage(c.device ?? { viewport: { width: 1280, height: 720 } }); close = () => b.close(); await p.goto(`${O}/`, { waitUntil: "commit" }); await p.waitForTimeout(700); await c.before?.(p); pdf = await p.pdf({ preferCSSPageSize: true, printBackground: true }); }
    else { const dir = mkdtempSync("/tmp/dlg-"), out = `${dir}/out`, P = "print.printer_Mozilla_Save_to_PDF."; mkdirSync(out); mkdirSync(`${dir}/p/Default`, { recursive: true });
      const appState = JSON.stringify({ version: 2, recentDestinations: [{ id: "Save as PDF", origin: "local", account: "", capabilities: {}, displayName: "", extensionId: "", extensionName: "", icon: "" }], selectedDestinationId: "Save as PDF" }), { isMobile, ...view } = (c.device ?? { viewport: { width: 1280, height: 720 } }) as { isMobile?: boolean };
      if (engine === "chrome") writeFileSync(`${dir}/p/Default/Preferences`, JSON.stringify({ printing: { print_preview_sticky_settings: { appState } }, savefile: { default_directory: out }, download: { default_directory: out, prompt_for_download: false } }));
      const ctx = engine === "chrome" ? await pw.chromium.launchPersistentContext(`${dir}/p`, { headless: false, channel: "chrome", ...view, args: ["--kiosk-printing"], ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"] }) : await pw.firefox.launchPersistentContext(`${dir}/p`, { headless: true, ...view, firefoxUserPrefs: { "print.always_print_silent": true, print_printer: "Mozilla Save to PDF", "print.print_to_file": true, "print.print_to_filename": `${out}/a.pdf`, [`${P}print_to_file`]: true, [`${P}print_to_filename`]: `${out}/a.pdf` } });
      close = () => Promise.race([ctx.close(), wait(3000)]); const p = await ctx.newPage(); await p.goto(`${O}/`, { waitUntil: "commit" }); await p.waitForTimeout(700); await c.before?.(p); await Promise.race([p.evaluate(() => { setTimeout(() => print(), 0); }), wait(3000)]);
      for (let k = 0; k < 60 && !pdf; k++) { await wait(250); const f = readdirSync(out).find((x) => x.endsWith(".pdf")); if (f) { const s = statSync(`${out}/${f}`).size; await wait(500); if (s && s === statSync(`${out}/${f}`).size) pdf = readFileSync(`${out}/${f}`); } } }
    await close(); if (!pdf) { console.log(`✗ ${name}, ${which}: no paper came out`); bad++; continue; }
    writeFileSync(`/tmp/shots/${mode}-${engine}-${name.replace(/\W+/g, "-")}-${which}.pdf`, pdf); const r = await read(pdf), all = Array.from({ length: c.marks }, (_, i) => String(i).padStart(3, "0")); lost[which] = all.filter((m) => !r.marks.has(m));
    const complete = !lost[which].length && r.pics === (c.pics ?? 0) && (!c.has || r.all.includes(c.has)); let ok = true, why = "";
    if (which === "now") { if (c.whole && !complete) why = "not whole"; if (c.line !== r.line) why += ` line ${r.line}`; if (c.has && !r.all.includes(c.has)) why += " what was typed"; const less = lost.now.filter((m) => !lost.main.includes(m)); if (less.length) why += ` less than main: ${less}`; ok = !why; if (!ok) bad++; }
    console.log(`${ok ? "N" : "✗"} ${name} | ${which} | ${r.sheets} sheets | ${lost[which].length} of ${c.marks} lines lost${c.pics ? ` | ${r.pics} of ${c.pics} pictures` : ""}${c.has ? ` | typed ${r.all.includes(c.has)}` : ""} | says it is incomplete: ${r.line}${why && ` | WRONG: ${why}`}`);
  }
}
if (mode === "idle") { const ONE = ["--disable-features=IsolateSandboxedIframes,IsolateOrigins,site-per-process", "--disable-site-isolation-trials"]; // nobody prints: how much is asked for and worked, for 40 seconds
  const b = engine === "chrome" ? await pw.chromium.launch({ channel: "chrome", args: ONE }) : await pw[engine as "firefox"].launch(), ten = Array.from({ length: 10 }, (_, i) => `<img width="300" height="200" src="/img/${i}">`).join("");
  const pages: Record<string, string> = { "still": doc(ps(100) + ten), "a clock": doc(ps(100) + ten + `<b id="c">.</b><script>var n=0;setInterval(function(){c.textContent="12:"+(10+n++)},1000)</script>`), "moves in every frame": doc(ps(100) + ten + `<i id="m" style="display:block">.</i><script>(function f(){m.style.transform="rotate("+performance.now()+"deg)";requestAnimationFrame(f)})()</script>`), "grows by a line every second": doc(ps(100) + ten + `<ul></ul><script>setInterval(function(){document.querySelector("ul").insertAdjacentHTML("beforeend","<li>one more line of the feed</li>")},1000)</script>`), "a reader who types for 10 s": doc(`<input id="field">` + ps(100) + ten) };
  for (const [name, html] of Object.entries(pages)) for (which of ["main", "refused", "now"]) for (const device of engine === "chrome" && name === "still" ? ["computer", "tablet"] : ["computer"]) { source = html; hits = []; const p = await b.newPage(device === "tablet" ? TABLET : { viewport: { width: 1280, height: 720 } });
    await p.addInitScript(`if(location.pathname==="/doc")(()=>{window.copies=0;const seen=new Set();addEventListener("message",e=>{if(e.data&&e.data.type==="wd:copy"&&e.data.pages)copies++});const s=HTMLIFrameElement.prototype})();`);
    const cdp = engine === "chrome" ? await p.context().newCDPSession(p) : null; await cdp?.send("Performance.enable"); await p.goto(`${O}/`); if (name.startsWith("a reader")) { await wait(2000); await p.frames()[1].locator("#field").pressSequentially("x".repeat(50), { delay: 200 }); await wait(28000); } else await wait(40000);
    const m = cdp ? Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value])) : {}, copies = await p.frames()[1].evaluate("copies"), pics = hits.filter((h) => h.startsWith("/img")).length;
    console.log(`N ${engine}, ${device}, ${name}, ${which}: ${copies} copies in 40 s, ${pics} requests for 10 pictures${cdp ? `, script ${Math.round(m.ScriptDuration * 1000)} ms and layout ${Math.round((m.LayoutDuration + m.RecalcStyleDuration) * 1000)} ms all in one process, ${m.Nodes} nodes` : ""}`); if (which === "now" && pics > 30) { bad++; console.log("✗ more than three times the pictures"); } await p.close(); }
  await b.close(); }
server.closeAllConnections(); server.close(); process.exit(bad ? 1 : 0);
