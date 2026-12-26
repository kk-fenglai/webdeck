// Temporary: Chrome's own print dialog, opened by window.print() on a public page: what its box says, and what it shows before and after a click on it.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { SLIDES } from "./ink.mts";
import { open, publicPage } from "./pb.mts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), of = (k: string, w: string) => SLIDES.find((s) => s.kind === k && s.what === w)!.md, MD = [of("cover", "bars"), of("cover", "text"), of("plain", "table")].join("\n\n---\n\n");
let found = 0;
for (const [name, where] of [["now", "none"], ["with the line", "slides"]] as const) {
  const ctx = await pw.chromium.launchPersistentContext(mkdtempSync("/tmp/ui-"), { headless: false, channel: "chrome", viewport: null, args: ["--remote-debugging-port=9333", "--window-size=1500,950", "--window-position=0,0"], ignoreDefaultArgs: ["--disable-component-extensions-with-background-pages"] });
  const { page } = await open(ctx as never, publicPage(MD, "signal", where)); await page.waitForTimeout(600);
  await Promise.race([page.evaluate(() => { setTimeout(() => print(), 0); }), wait(2000)]); await wait(5000);
  const list = (await (await fetch("http://127.0.0.1:9333/json/list")).json()) as { url: string; type: string; webSocketDebuggerUrl: string }[], ui = list.find((x) => x.url.startsWith("chrome://print"));
  const shot = (n: string) => execFileSync("import", ["-window", "root", `/tmp/shots/dialog-${name.replaceAll(" ", "-")}-${n}.png`]);
  if (!ui) { console.log(`✗ no dialog among ${list.map((x) => `${x.type} ${x.url.slice(0, 40)}`)}`); shot("nothing"); await ctx.close(); continue; }
  const ws = new WebSocket(ui.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r)); let id = 0;
  const run = (expression: string) => new Promise<unknown>((r) => { const n = ++id, on = (e: MessageEvent) => { const m = JSON.parse(e.data); if (m.id === n) { ws.removeEventListener("message", on); r(m.result?.result?.value ?? JSON.stringify(m)); } }; ws.addEventListener("message", on); ws.send(JSON.stringify({ id: n, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
  const deep = `const all=(r,s)=>{const o=[...r.querySelectorAll(s)];for(const e of r.querySelectorAll('*'))if(e.shadowRoot)o.push(...all(e.shadowRoot,s));return o};`;
  const more = () => run(`(()=>{${deep}const m=all(document,'print-preview-more-settings')[0];m&&m.shadowRoot.querySelector('#label,div')?.click();return !!m})()`), box = () => run(`(()=>{${deep}const b=all(document,'#cssBackground')[0];return b?JSON.stringify({label:b.textContent.trim(),ticked:b.checked}):'no box: '+all(document,'cr-checkbox').map(x=>x.id)})()`);
  await more(); await wait(800); console.log(`N Chrome's dialog, ${name}, as it opens: ${await box()}`); if (String(await box()).includes('"ticked":false')) found++; shot("opened");
  await run(`(()=>{${deep}all(document,'#cssBackground')[0]?.click()})()`); await wait(4000); console.log(`N Chrome's dialog, ${name}, after a click: ${await box()}`); shot("clicked");
  ws.close(); await Promise.race([ctx.close(), wait(4000)]);
}
process.exit(found === 2 ? 0 : 1);
