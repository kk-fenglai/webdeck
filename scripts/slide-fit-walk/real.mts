// Temporary: a reader's own browser: Google Chrome with a window, keys and pointer from the X server, and nothing that emulates focus.
// The link is opened and printed without a click in the slides.  real.mts <folder>
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { slidesReader } from "../../apps/web/lib/slides/frame.ts";
import { read } from "./pages.mts";
import { build } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
const out = process.argv[2], sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), x = (...a: (string | number)[]) => execFileSync("xdotool", a.map(String)).toString().trim();
const html = slidesReader({ html: build(deck([FITS(false)[0], LONG[0][1](false)], false), "light", "en"), lang: "en", title: "Reader", langs: ["en"], end: "", head: "" });
const swap = (s: string, a: string, b: string) => { if (s.split(a).length !== 2) throw new Error(`not once: ${a}`); return s.replace(a, () => b); };
const FOCUS = "f.focus();\n", GO = `if(e.source===parent&amp;&amp;d&amp;&amp;d.type===&quot;wd:go&quot;`;
/** Two ways to mend it, tried on the page that is sent. */
const TRY: Record<string, string> = {
  "as it is": html,
  "focus once the frame has loaded": swap(html, FOCUS, `f.focus();f.addEventListener("load",function(){if(document.activeElement===f||document.activeElement===document.body){f.blur();f.focus()}});\n`),
  "the page around listens too": swap(swap(html, FOCUS, `f.focus();function ask(){f.contentWindow.postMessage({type:"wd:paper"},"*")}
window.addEventListener("keydown",function(e){if(e.key==="Control"||e.key==="Meta")ask()},true);window.addEventListener("blur",function(){if(!document.hasFocus())ask()});document.documentElement.addEventListener("mouseleave",ask);\n`),
    GO, `if(e.source===parent&amp;&amp;d&amp;&amp;d.type===&quot;wd:paper&quot;)first();${GO}`),
};
const server = createServer((q, r) => { const i = Number(new URL(q.url!, "http://x").searchParams.get("v") ?? -1); r.setHeader("content-type", "text/html; charset=utf-8"); r.end(Object.values(TRY)[i] ?? "<title>other</title>"); }).listen(8099);
const HOW: Record<string, () => Promise<void>> = {
  "nothing": async () => {},
  "Ctrl": async () => { x("key", "Control_L"); },
  "pointer up to the tabs": async () => { x("mousemove", 640, 500); await sleep(150); for (const y of [400, 250, 140, 60, 15]) { x("mousemove", 640, y); await sleep(40); } },
  "another window": async () => { x("key", "ctrl+n"); await sleep(900); x("key", "ctrl+w"); },
  "a click, then Ctrl": async () => { x("mousemove", 640, 500, "click", 1); await sleep(200); x("key", "Control_L"); },
  "arrow key": async () => { x("key", "Right"); },
  "Ctrl+P": async () => { x("keydown", "Control_L"); await sleep(120); x("key", "p"); await sleep(60); x("keyup", "Control_L"); },
};
for (const [v, name] of Object.keys(TRY).entries()) for (const how of Object.keys(HOW)) {
  const home = `${process.env.RUNNER_TEMP}/chrome/${v}-${how.replace(/\W+/g, "-")}`, pdfs = `${home}/pdf`; mkdirSync(`${home}/Default`, { recursive: true }); mkdirSync(pdfs);
  writeFileSync(`${home}/Default/Preferences`, JSON.stringify({ savefile: { default_directory: pdfs }, download: { default_directory: pdfs }, printing: { print_preview_sticky_settings: { appState: JSON.stringify({ version: 2, recentDestinations: [{ id: "Save as PDF", origin: "local", account: "" }], selectedDestinationId: "Save as PDF", isCssBackgroundEnabled: true, isHeaderFooterEnabled: false }) } } }));
  // park the pointer over the slides, as after pressing a link in a chat
  x("mousemove", 640, 450);
  const c = spawn("google-chrome", [`--user-data-dir=${home}`, "--no-first-run", "--no-default-browser-check", "--disable-search-engine-choice-screen", "--password-store=basic", "--kiosk-printing", "--remote-debugging-port=9333", "--window-position=0,0", "--window-size=1280,900", `http://localhost:8099/?v=${v}`], { stdio: "ignore" });
  const ended = new Promise((r) => c.on("exit", r)); let page: any;
  for (let i = 0; i < 60 && !page; i++) { await sleep(150); page = await fetch("http://127.0.0.1:9333/json").then((r) => r.json()).then((l: any[]) => l.find((t) => t.type === "page" && t.url.includes("8099"))).catch(() => null); }
  // reads values and does nothing else: Playwright would tell every frame that it has the focus
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0;
  const ev = (expression: string) => new Promise<any>((r) => { const n = ++id; const on = (m: MessageEvent) => { const d = JSON.parse(m.data); if (d.id === n) { ws.removeEventListener("message", on); r(d.result?.result?.value); } }; ws.addEventListener("message", on); ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression, returnByValue: true } })); });
  for (let i = 0; i < 40 && !(await ev(`!!(window.webdeck&&webdeck.index)`)); i++) await sleep(100);
  await sleep(700); const say = `JSON.stringify({slides:getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"),pages:getComputedStyle(document.documentElement).getPropertyValue("--wd-pages"),slide:webdeck.index,focus:document.hasFocus(),on:document.activeElement.tagName})`;
  await HOW[how](); await sleep(500); const said = await ev(say); let paper = "";
  if (how === "Ctrl+P") { let file; for (let i = 0; i < 40 && !file; i++) { await sleep(150); file = readdirSync(pdfs).find((f) => f.endsWith(".pdf")); } await sleep(300);
    if (file) { const pdf = readFileSync(`${pdfs}/${file}`), pages = await read(pdf), rows = pages.flat().filter((i) => /HX-\d{3}/.test(i.text) && i.bottom <= 720).length; writeFileSync(`${out}/real-${v}.pdf`, pdf); paper = ` paper: ${pages.length} pages, ${rows} rows on them`; } else { paper = " no file was saved"; } }
  if (how === "nothing" || paper.startsWith(" no")) try { execFileSync("import", ["-window", "root", `${out}/real-${v}-${how.replace(/\W+/g, "-")}.png`]); } catch {}
  console.log(`${name} | ${how}: ${said}${paper}`);
  ws.close(); c.kill(); await Promise.race([ended, sleep(3000)]); if (existsSync(`${home}/SingletonLock`)) c.kill("SIGKILL");
}
server.close(); process.exit(0);
