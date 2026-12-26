// Temporary: a reader's own browser: Google Chrome with a window, keys and pointer from the X server, and nothing that emulates focus.
// The page is never clicked: Ctrl has to be heard, an arrow has to turn the slide, and Ctrl+P has to print every row.  real.mts <folder> [name of a try]
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { slidesReader } from "../../apps/web/lib/slides/frame.ts";
import { read } from "./pages.mts";
import { build } from "./lib.mts";
import { deck, FITS, LONG } from "./decks.mts";
const out = process.argv[2], only = process.argv[3], sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), x = (...a: (string | number)[]) => execFileSync("xdotool", a.map(String)).toString().trim();
const html = slidesReader({ html: build(deck([FITS(false)[0], LONG[0][1](false)], false), process.env.THEME || "light", "en"), lang: "en", title: "Reader", langs: ["en"], end: "", head: `<script>addEventListener("pageshow",function(e){window.kept=e.persisted});addEventListener("message",function(e){if(e.data&&e.data.type==="wd:state"&&!window.first)window.first=[e.data.focus,document.hasFocus(),document.hidden]})</script>` });
const swap = (s: string, ...pairs: [string, string][]) => pairs.reduce((s, [a, b]) => { if (s.split(a).length !== 2) throw new Error(`not once: ${a}`); return s.replace(a, () => b); }, s);
const FIRST: [string, string] = ["if(k!==last){last=k;", "if(k!==last){if(!last)m.focus=document.hasFocus();last=k;"], READY = `if(!ready){ready=true;tell("webdeck:ready")}`, GIVE = "if(document.activeElement===f||document.activeElement===document.body){f.blur();f.focus()}";
const mended = html.includes("m.focus=document.hasFocus()");
const TRY: Record<string, string> = mended ? { "as in the branch": html } : {
  "as it is": html,
  "asked for": swap(html, FIRST, [READY, `if(!ready){ready=true;if(d.focus===false){${GIVE}}tell("webdeck:ready")}`]),
  "and in a window without focus, once it has it": swap(html, FIRST, [READY, `if(!ready){ready=true;if(d.focus===false){if(document.hasFocus())give();else window.addEventListener("focus",give,{once:true})}tell("webdeck:ready")}`], ["function tell(", `function give(){${GIVE}}\nfunction tell(`]),
};
const server = createServer((q, r) => { const u = new URL(q.url!, "http://x"), v = Number(u.searchParams.get("v") ?? -1); r.setHeader("content-type", "text/html; charset=utf-8");
  r.end(u.pathname === "/start" ? `<title>Start</title><body style="margin:0"><a style="display:block;height:900px" href="/${u.search}">open</a>` : (Object.values(TRY)[v] ?? "<title>Other</title>another page")); }).listen(8099);
let bad = 0; const mine = process.env.RUNNER_TEMP ?? "/tmp";
type Tab = { ev: (e: string) => Promise<any>; go: (url: string) => Promise<unknown>; close: () => void };
const tab = async (port: number, path: string): Promise<Tab> => {
  let page: any; for (let i = 0; i < 150 && !page; i++) { await sleep(100); page = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((l: any[]) => l.find((t) => t.type === "page" && new URL(t.url).port === "8099" && new URL(t.url).pathname === path)).catch(() => null); }
  if (!page) throw new Error(`no tab ${path}`);
  // reads values and does nothing else: Playwright would tell every frame that it has the focus
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let id = 0;
  const send = (method: string, params: object) => new Promise<any>((r) => { const n = ++id; const on = (m: MessageEvent) => { const d = JSON.parse(m.data); if (d.id === n) { ws.removeEventListener("message", on); r(d.result); } }; ws.addEventListener("message", on); ws.send(JSON.stringify({ id: n, method, params })); });
  return { ev: async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value, go: (url) => send("Page.navigate", { url }), close: () => ws.close() };
};
const SEE = `JSON.stringify({pages:getComputedStyle(document.documentElement).getPropertyValue("--wd-pages"),slide:webdeck.index,window:document.hasFocus(),on:document.activeElement.tagName,kept:window.kept,first:window.first})`;
const loaded = async (t: Tab) => { for (let i = 0; i < 60 && !(await t.ev(`!!(window.webdeck&&webdeck.index)`).catch(() => false)); i++) await sleep(100); await sleep(700); };
/** How the reader comes to the page. */
const CAME = process.env.THEME ? ["opened"] : ["opened", "in a tab behind, by a press on the tab", "in a tab behind, by Ctrl+Tab", "reloaded", "back from another page"];
const DOES = process.env.THEME ? ["Ctrl+P"] : ["Ctrl", "arrow", "Ctrl+P"], ROUNDS = +(process.env.ROUNDS ?? 1); let port = 9333;
const once = async (v: number, came: string, does: string) => {
  const home = `${mine}/chrome/${v}-${came}-${does}`.replace(/[^\w/.-]+/g, "-"), pdfs = `${home}/pdf`; mkdirSync(`${home}/Default`, { recursive: true }); mkdirSync(pdfs, { recursive: true });
  writeFileSync(`${home}/Default/Preferences`, JSON.stringify({ savefile: { default_directory: pdfs }, download: { default_directory: pdfs }, printing: { print_preview_sticky_settings: { appState: JSON.stringify({ version: 2, recentDestinations: [{ id: "Save as PDF", origin: "local", account: "" }], selectedDestinationId: "Save as PDF", isCssBackgroundEnabled: process.env.GROUND !== "off", isHeaderFooterEnabled: false }) } } }));
  port++; const query = `?v=${v}${does === "arrow" ? "&mode=present" : ""}`, behind = came.startsWith("in a tab");
  x("mousemove", 640, 450);
  const c = spawn("google-chrome", [`--user-data-dir=${home}`, "--no-first-run", "--no-default-browser-check", "--disable-search-engine-choice-screen", "--password-store=basic", "--kiosk-printing", `--remote-debugging-port=${port}`, "--window-position=0,0", "--window-size=1280,900", `http://localhost:8099/${behind ? "start" : ""}${query}`], { stdio: "ignore" });
  const ended = new Promise((r) => c.on("exit", r)); let t: Tab;
  try {
  if (behind) { const s = await tab(port, "/start"); await sleep(500); s.close(); x("click", 2); t = await tab(port, "/"); await loaded(t);
    const hidden = await t.ev("document.hidden"); if (!hidden) console.log("  the tab is not behind"); if (came.includes("Ctrl+Tab")) x("key", "ctrl+Tab"); else x("mousemove", 380, 18, "click", 1); await sleep(600); if (await t.ev("document.hidden")) console.log("  the tab was not brought to the front"); }
  else { t = await tab(port, "/"); await loaded(t); }
  if (came === "reloaded") { await t.ev("window.old=1"); x("key", "F5"); for (let i = 0; i < 40 && (await t.ev("window.old").catch(() => 1)); i++) await sleep(50); await loaded(t); }
  if (came.startsWith("back")) { await t.go("http://localhost:8099/other"); await sleep(700); if ((await t.ev("document.title")) !== "Other") console.log("  did not leave"); x("key", "alt+Left"); await sleep(500); await loaded(t); }
  const before = JSON.parse(await t.ev(SEE)); let good = before.pages === "", said = "";
  if (does === "Ctrl") x("key", "Control_L"); else if (does === "arrow") x("key", "Right"); else if (does === "Ctrl+P") { x("keydown", "Control_L"); await sleep(120); x("key", "p"); await sleep(60); x("keyup", "Control_L"); }
  else if (does === "menu by keyboard") { x("key", "alt+f"); await sleep(500); x("key", "p"); } else if (does === "right click") { x("mousemove", 640, 450, "click", 3); await sleep(500); x("key", "p"); }
  await sleep(600);
  if (["Ctrl", "arrow"].includes(does)) { const now = JSON.parse(await t.ev(SEE)); good &&= does === "Ctrl" ? now.pages === "6" : now.slide === before.slide + 1; said = JSON.stringify([before, now]); }
  else { let file; for (let i = 0; i < 30 && !file; i++) { await sleep(150); file = readdirSync(pdfs).find((f) => f.endsWith(".pdf")); } await sleep(300);
    if (file) { const pdf = readFileSync(`${pdfs}/${file}`), pages = await read(pdf), rows = new Set(pages.map((p) => p.map((i) => i.text.replace(/\s/g, "")).join("")).join("").match(/HX-\d{3}/g)).size; good &&= (process.env.THEME || pages.length === 6) && rows === 12; said = `${pages.length} pages, ${rows} rows of 12`; writeFileSync(`${out}/real-${v}-${CAME.indexOf(came)}-${does}.pdf`.replace(/ /g, "-"), pdf); }
    else { good = false; said = "nothing was printed"; try { execFileSync("import", ["-window", "root", `${out}/real-${v}-${does}.png`.replace(/ /g, "-")]); } catch {} } }
  if (!good && v === Object.keys(TRY).length - 1) bad++;
  console.log(`${Object.keys(TRY)[v]} | ${came} | ${does}: ${good ? "yes" : "NO "} ${said}`);
  t.close();
  } finally { c.kill(); await Promise.race([ended, sleep(3000)]); try { execFileSync("pkill", ["-KILL", "-f", home]); } catch {} }
};
for (const [v, name] of Object.keys(TRY).entries()) { if (only && name !== only) continue; for (let n = 0; n < ROUNDS; n++) for (const came of CAME) for (const does of DOES) { if (n && does === "Ctrl+P") continue; if (name === "as it is" && does === "Ctrl+P" && came !== "opened") continue; await once(v, came, does).catch((e) => { bad++; console.log(`${name} | ${came} | ${does}: NO  ${e.message}`); }); }
  if (name !== "as it is" && !process.env.THEME) for (const does of ["menu by keyboard", "right click"]) await once(v, "opened", does).catch((e) => console.log(`${name} | ${does}: NO  ${e.message}`)); }
server.close(); process.exit(bad ? 1 : 0);
