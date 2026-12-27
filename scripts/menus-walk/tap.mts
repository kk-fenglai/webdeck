// Temporary: what the page around hears of a tap on a frame.   tap.mts webkit | chromium | firefox | iphone
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";

/* eslint-disable @typescript-eslint/no-explicit-any */
const who = process.argv[2], O = "http://localhost:8099";
const inner = "<!doctype html><meta name=viewport content='width=device-width'><body style='margin:0;font:20px sans-serif'><h1>Inside</h1><p>words</p>";
const WAYS = ["plain", "none", "cover"], FRAMES = ["srcdoc", "sandboxed"];
createServer((q, r) => {
  const u = new URL(q.url!, O);
  if (u.pathname === "/inner") return void r.writeHead(200, { "content-type": "text/html", "content-security-policy": "sandbox allow-scripts" }).end(inner);
  const way = u.searchParams.get("way"), frame = u.searchParams.get("frame") === "srcdoc" ? `srcdoc="${inner}"` : 'src="/inner"';
  r.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>body{margin:0}main{position:absolute;inset:100px 0 0;background:#eee}.f{position:absolute;inset:100px 20px 20px}iframe{width:100%;height:100%;border:0;background:#fff}
    ${way!.startsWith("none") ? "iframe{pointer-events:none}" : ""}${way === "none-pointer" ? "main{cursor:pointer}" : ""}${way === "cover" ? ".f::after{content:'';position:absolute;inset:0}" : ""}</style>
    <button style="height:60px;width:120px">Menu</button><main><div class=f><iframe ${frame}></iframe></div></main>
    <script>log=[];for(const t of ["touchstart","touchend","pointerdown","pointercancel","mousedown","click"])document.addEventListener(t,e=>log.push(t+">"+e.target.tagName),true);addEventListener("blur",()=>log.push("blur"))</script>`);
}).listen(8099);
type Page = { open(url: string): Promise<void>; tap(x: number, y: number): Promise<void>; run(js: string): Promise<any> };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let page: Page, end = async () => {};
if (who === "iphone") {
  execFileSync("sudo", ["safaridriver", "--enable"]);
  const driver = spawn("safaridriver", ["-p", "4444"], { stdio: "inherit" });
  await wait(3000);
  const ask = async (method: string, path: string, body?: object) => { const r: any = await (await fetch(`http://localhost:4444/session${path}`, { method, signal: AbortSignal.timeout(path ? 60_000 : 280_000), ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) })).json(); if (r.value?.error) throw new Error(JSON.stringify(r.value).slice(0, 400)); return r.value; };
  console.log("TAP iphone: asking for a session");
  const made = await ask("POST", "", { capabilities: { alwaysMatch: { browserName: "Safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceType": "iPhone" } } });
  console.log("TAP iphone", JSON.stringify(made.capabilities).slice(0, 300));
  const s = `/${made.sessionId}`;
  page = {
    open: (url) => ask("POST", `${s}/url`, { url }),
    run: (js) => ask("POST", `${s}/execute/sync`, { script: `return ${js}`, args: [] }),
    tap: async (x, y) => { await ask("POST", `${s}/actions`, { actions: [{ type: "pointer", id: "f", parameters: { pointerType: "touch" }, actions: [{ type: "pointerMove", duration: 0, x, y }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 80 }, { type: "pointerUp", button: 0 }] }] }); },
  };
  end = async () => { await ask("DELETE", s).catch(() => {}); driver.kill(); };
} else {
  const browser = await createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core")[who].launch();
  const p = await (await browser.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true, ...(who === "firefox" ? {} : { isMobile: true }) })).newPage();
  page = { open: async (url) => { await p.goto(url); }, run: (js) => p.evaluate(js), tap: (x, y) => p.touchscreen.tap(x, y) };
  end = () => browser.close();
}
let failed = 0;
for (const frame of FRAMES) for (const way of WAYS) for (const [place, x, y] of [["button then frame", 195, 450], ["button then empty place", 195, 140]] as const) try {
  await page.open(`${O}/?way=${way}&frame=${frame}`);
  await wait(600);
  await page.tap(40, 30);
  await wait(500);
  const before = await page.run("log.splice(0).join(' ')");
  await page.tap(x, y);
  await wait(700);
  console.log(`TAP ${who} ${frame} ${way}, ${place}: ${await page.run("log.join(' ')") || "nothing"}   (button: ${before})`);
} catch (e) { failed++; console.log(`TAP ${who} ${frame} ${way}, ${place}: ${String(e).slice(0, 300)}`); if (failed > 1) break; }
await end();
process.exit(0);
