// Temporary: real browsers with a window, keys from the X server, and no protocol that emulates focus: the page itself reports what happens to it.
// The window is without focus when the slides speak first, then gets it back, and nobody clicks. Then what must stay as it was.  lost.mts <chrome|firefox|webkit> <folder>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { slidesReader } from "../../apps/web/lib/slides/frame.ts";
import { build } from "./lib.mts";
const [engine, out] = process.argv.slice(2), N = +(process.env.N ?? 8), only = process.env.ONLY?.split(","), what = process.env.WHAT?.split(",");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)), x = (...a: (string | number)[]) => execFileSync("xdotool", a.map(String)).toString().trim();
const LOG = (where: string, send: string) => `function log(k,v){${send}}addEventListener("focus",function(e){if(e.target===window)log("${where} window focus",at())},true);addEventListener("blur",function(e){if(e.target===window)log("${where} window blur",at())},true);addEventListener("keydown",function(e){log("${where} key",e.key)},true);`;
const HEAD = `<script>(function(){var load=Math.random().toString(36).slice(2,8),i=0,was="";function at(){var a=document.activeElement;return (a?a.id||a.tagName:"none")+" "+document.hasFocus()}
${LOG("outer", `fetch("/log",{method:"POST",keepalive:true,body:JSON.stringify({load:load,i:i++,t:Math.round(performance.now()),k:k,v:v})})`)}
var F=HTMLElement.prototype.focus;HTMLElement.prototype.focus=function(){if(this.id==="wd-frame")log("give",at());return F.apply(this,arguments)};
addEventListener("message",function(e){var d=e.data;if(d.type==="log")log(d.k,d.v);else if(d.type==="wd:state")log("state",[d.slide,d.focus,document.hasFocus(),document.hidden]);else if(d.type==="wd:pages")log("pages",d.pages)});
setInterval(function(){var n=at();if(n!==was)log("at",was=n)},40)})()</script>`;
const END = `<script>(function(){function at(){var a=document.activeElement;return (a?a.getAttribute("href")||a.tagName:"none")+" "+document.hasFocus()}${LOG("frame", `parent.postMessage({type:"log",k:k,v:v},"*")`)}addEventListener("focusin",function(){log("frame at",at())})})()</script>`;
const html = slidesReader({ html: build(["# A\n\n[one](https://one.example.com) [two](https://two.example.com)", ...Array.from({ length: 79 }, (_, i) => `## B${i}\n\n- one`)].join("\n\n---\n\n"), "light", "en"), lang: "en", title: "Reader", langs: ["en"], end: END, head: HEAD });
const LINE = `window.addEventListener("focus",function(){setTimeout(function(){if(document.activeElement===document.body)f.focus()})});`;
const swap = (to: string) => { if (html.split(LINE).length !== 2) throw new Error("the line is not there once"); return html.replace(LINE, () => to); };
const V: Record<string, string> = !html.includes(LINE) ? { branch: html } : { "as it is": html,
  "given by what is active later": swap(`window.addEventListener("focus",function(){setTimeout(function(){var a=document.activeElement;if(a===document.body)f.focus();else if(a===f){f.blur();f.focus()}})});`),
  "given by what is active then": swap(`window.addEventListener("focus",function(){var lost=document.activeElement===f;setTimeout(function(){var a=document.activeElement;if(a===document.body)f.focus();else if(lost&&a===f){f.blur();f.focus()}})});`) };
type Entry = { load: string; i: number; t: number; k: string; v: any }; let L: Entry[] = [];
const OWN = `<input id="own"><input id="own2"><script>document.getElementById("own").focus()</script>`;
const server = createServer((q, r) => { const u = new URL(q.url!, "http://x");
  if (u.pathname === "/log") { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { L.push(JSON.parse(b)); r.end(); }); return; }
  r.setHeader("content-type", "text/html; charset=utf-8"); r.setHeader("cache-control", "no-store"); const h = Object.values(V)[+u.pathname.slice(2)]; r.end(u.pathname.startsWith("/v") && h ? (u.searchParams.has("own") ? h.replace("</body></html>", () => `${OWN}</body></html>`) : h) : "<title>Begin</title>begin"); }).listen(8099);
const until = async (f: () => unknown, ms = 8000) => { for (let i = 0; i < ms / 10; i++) { if (f()) return true; await sleep(10); } return false; };
let old = new Set<string>(); /** What the newest page said: one that is being left still talks. */ const mine = () => L.filter((e) => !old.has(e.load)), fresh = () => { old = new Set([...old, ...L.map((e) => e.load)]); L = []; };
const states = () => mine().filter((e) => e.k === "state"), count = (k: string) => mine().filter((e) => e.k === k).length;
const story = () => { const by = [...new Set(L.map((e) => e.load))]; return by.map((l) => L.filter((e) => e.load === l).sort((a, b) => a.i - b.i).map((e) => `${e.t} ${e.k} ${JSON.stringify(e.v)}`).join("; ")).join("\n      || "); };
const home = `${process.env.RUNNER_TEMP ?? "/tmp"}/lost-${engine}`; mkdirSync(home, { recursive: true });
if (engine === "firefox") writeFileSync(`${home}/user.js`, Object.entries({ "browser.aboutwelcome.enabled": false, "browser.shell.checkDefaultBrowser": false, "datareporting.policy.dataSubmissionEnabled": false, "browser.startup.page": 0, "browser.newtabpage.enabled": false, "app.normandy.enabled": false, "termsofuse.bypassNotification": true, "browser.urlbar.autoFill": false, "sidebar.revamp": false }).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n"));
const [cmd, ...args] = engine === "chrome" ? ["google-chrome", `--user-data-dir=${home}`, "--no-first-run", "--no-default-browser-check", "--disable-search-engine-choice-screen", "--password-store=basic", "--window-position=0,0", "--window-size=1280,900"] : engine === "firefox" ? ["firefox", "--no-remote", "--profile", home, "--width", "1280", "--height", "900"] : ["epiphany", `--profile=${home}`];
const app = spawn(cmd, [...args, "http://localhost:8099/begin"], { stdio: "ignore", detached: true }), xterm = spawn("xterm", ["-T", "other-window", "-geometry", "20x4+1240+900", "-e", "sleep", "9999"], { stdio: "ignore" });
const found = async (...a: string[]) => { for (let i = 0; i < 100; i++) { try { return x("search", ...a).split("\n").at(-1)!; } catch { await sleep(300); } } try { execFileSync("import", ["-window", "root", `${out}/lost-${engine}-none.png`]); } catch {} throw new Error(`no window ${a}`); };
const other = await found("--name", "^other-window$"), main = await found("--onlyvisible", "--name", "Begin"); await sleep(2500);
if (engine === "webkit") { x("windowsize", main, 1280, 900); x("windowmove", main, 0, 0); }
const go = (w: string) => x("windowactivate", "--sync", w), picture = (n: string) => { try { execFileSync("import", ["-window", "root", `${out}/lost-${engine}-${n}.png`]); } catch {} };
go(main); x("mousemove", 640, 500); await sleep(500); picture("begin");
/** A new page, as a reader types its address. */
const open = async (v: number, more = "") => { fresh(); x("key", "ctrl+l"); await sleep(150); x("type", "--delay", 4, `localhost:8099/v${v}?mode=present&n=${Math.random().toString(36).slice(2, 7)}${more}`); x("key", "Delete"); x("key", "Return"); if (!(await until(() => states().length))) { picture("not-open"); throw new Error("the page did not open"); } await sleep(900); };
/** F5; answers once the new page is on its way. */
const reload = () => { fresh(); x("key", "F5"); };
const turned = async () => { const now = states().at(-1)?.v[0]; x("key", "Right"); return until(() => states().at(-1)?.v[0] === now + 1, 1200); };
const tail = () => { const s = states()[0]?.v; return `first word [frame has focus ${s?.[1]}, window has focus ${s?.[2]}, hidden ${s?.[3]}]`; };
let bad = 0; const names = Object.keys(V), last = names.length - 1;
for (const [v, name] of names.entries()) { if (only && !only.includes(String(v))) continue;
  const say = (label: string, ok: boolean, more = "") => { if (!ok) bad++; console.log(`${ok ? "yes" : "NO "} ${name} | ${label} ${more}`); };
  const part = async (label: string, f: () => Promise<void>) => { if (what && !what.some((w) => label.startsWith(w))) return; try { await f(); } catch (e: any) { say(label, false, e.message); } };
  for (const [label, back] of [["lost: back at once after the first word", 0], ["lost: back 60 ms after the first word", 60], ["lost: back 400 ms after the first word", 400]] as const) await part(label, async () => {
    let ok = 0, n = 0, second = 0, click = 0, not = 0, shown = 0; await open(v);
    for (let k = 0; k < N; k++) { go(main); await sleep(150); reload(); go(other); if (!(await until(() => states().length))) { not++; continue; } const f = states()[0].v; if (back) await sleep(back); go(main); await sleep(500);
      if (f[1] !== false || f[2] !== false) { not++; continue; } n++;
      if (await turned()) ok++; else { const s = story(); if (await turned()) second++; else { x("click", 1); await sleep(200); if (await turned()) click++; } if (shown++ < 1) console.log(`   ${tail()}\n      ${s}`); } }
    if (ok === n) console.log(`   a good one: ${tail()}\n      ${story()}`);
    say(label, ok === n && n >= N * 0.8, `${ok} of ${n} arrows turned the slide; ${second} only at a second press, ${click} only after a click; ${not} not counted`); });
  await part("sweep", async () => { let n = 0, ok = 0, not = 0; const when: number[] = [], red: string[] = []; await open(v);
    for (let k = 0; k < N; k++) { go(main); await sleep(120); const ms = Math.round(Math.random() * 250); reload(); const t = Date.now(); go(other); let first = 0; until(() => states().length).then(() => (first = Date.now())); await sleep(Math.max(0, ms - (Date.now() - t))); go(main); const back = Date.now(); if (!(await until(() => first))) { not++; continue; } await sleep(450); const f = states()[0].v;
      if (f[1] !== false || f[2] !== false) { not++; continue; } n++; when.push(back - first); if (await turned()) ok++; else { const s = story(); const second = await turned(); x("click", 1); await sleep(200); red.push(`back ${back - first} ms after the first word, a second press ${second}, after a click ${await turned()}\n      ${s}`); } }
    when.sort((a, b) => a - b); red.forEach((r) => console.log(`   NOT TURNED ${r}`)); say("sweep", ok === n && n > 0, `${ok} of ${n} arrows turned the slide, window back ${when[0]} to ${when.at(-1)} ms after the first word (half before ${when[when.length >> 1]}); ${not} had the focus in time or did not come`); });
  await part("opened", async () => { await open(v); await sleep(1200); const g = count("give"), p = count("pages"); say("opened: no pages, no giving again and again, an arrow turns", p === 0 && g <= 2 && (await turned()), `${g} given, ${p} pages`); });
  await part("reloaded", async () => { let g = 0, p = 0, ok = 0; await open(v); for (let k = 0; k < 5; k++) { reload(); await until(() => states().length); await sleep(1200); g = Math.max(g, count("give")); p += count("pages"); if (await turned()) ok++; } say("reloaded: no pages, no giving again and again, an arrow turns", p === 0 && g <= 2 && ok === 5, `most ${g} given, ${p} pages, ${ok} of 5`); });
  await part("window", async () => { await open(v); L = L.filter((e) => e.k === "state"); go(other); await sleep(400); const p = count("pages"), g = count("give"); go(main); await sleep(1500); const m = count("give") - g, q = count("pages") - p; const s = story(); say("window left and back: nothing given, no pages because of it, an arrow turns", m === 0 && q === 0 && (await turned()), `on leaving ${p} pages; on return ${m} given, ${q} pages\n      ${s}`); });
  await part("tab", async () => { await open(v); L = L.filter((e) => e.k === "state"); x("key", "ctrl+t"); await sleep(900); const p = count("pages"), g = count("give"); x("key", "ctrl+w"); await sleep(1500); const m = count("give") - g, q = count("pages") - p; const s = story(); say("tab left and back: given at most once, no pages because of it, an arrow turns", m <= 1 && q === 0 && (await turned()), `on leaving ${p} pages; on return ${m} given, ${q} pages\n      ${s}`); });
  await part("control", async () => { await open(v, "&own"); const on = () => mine().filter((e) => e.k === "at").sort((a, b) => a.i - b.i).at(-1)?.v; const a = on(); go(other); await sleep(400); go(main); await sleep(900); const b = on(); reload(); go(other); await until(() => states().length); go(main); await sleep(900); const c = on(); say("control outside keeps the focus: opened, window back, reloaded without focus", [a, b, c].every((s) => s === "own true"), [a, b, c].join(" | ")); });
  await part("walk", async () => { await open(v, "&own"); const steps: string[] = [], step = async (k: string) => { L = []; x("key", k); await sleep(220); steps.push(`${k === "Tab" ? ">" : "<"}${L.filter((e) => ["at", "frame at"].includes(e.k)).sort((a, b) => a.i - b.i).map((e) => String(e.v).replace(" true", "").replace("https://", "").replace(".example.com", "")).join("+") || "-"}${count("give") ? `(given ${count("give")})` : ""}`); };
    await step("Tab"); for (let i = 0; i < 6; i++) await step("shift+Tab"); for (let i = 0; i < 9; i++) await step("Tab"); say("walk with Tab and Shift+Tab", true, steps.join(" ")); });
}
picture("end"); xterm.kill(); try { process.kill(-app.pid!, "SIGKILL"); } catch {} server.close(); process.exit(bad ? 1 : 0);
