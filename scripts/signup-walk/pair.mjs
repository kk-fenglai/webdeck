// pair.mjs <n> <how>: a plain page of its own, no product code. A password is sent in one window, then a button is pressed in a new one.
import { createServer } from "node:http"; import { createRequire } from "node:module";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core"), [n, how] = [Number(process.argv[2]), process.argv[3]];
const html = (b) => `<!doctype html><meta name=viewport content="width=device-width"><body style="margin:24px;font:16px sans-serif">${b}`, input = "style='display:block;width:100%;height:52px;margin:24px 0'";
const srv = createServer((q, r) => { if (q.method === "POST") { q.resume(); return void r.writeHead(303, { location: "/done" }).end(); } r.writeHead(200, { "content-type": "text/html" }).end(html(q.url === "/pw" ? `<form method=post><input name=email type=email ${input}><input name=password type=password ${input}><button type=submit ${input}>in</button></form>` : q.url === "/link" ? `<form method=post><input name=email type=email autofocus required ${input}><button type=submit ${input}>send</button></form>` : "done")); });
await new Promise((r) => srv.listen(Number(process.env.PORT), r)); const S = "http://localhost:" + process.env.PORT;
const b = await pw.firefox.launch({ firefoxUserPrefs: process.env.PREFS ? JSON.parse(process.env.PREFS) : undefined }), sum = {};
const open = async () => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "zh-CN" }), p = await c.newPage(); await p.addInitScript(() => { window.__l = []; for (const t of ["pointermove", "mousemove", "pointerdown", "mousedown", "pointerup", "mouseup", "click", "blur", "focus"]) window.addEventListener(t, (e) => { if (e.target === window || !/blur|focus/.test(t)) window.__l.push(`${t}@${Math.round(performance.now())}`); }, true); }); return { c, p }; };
const stop = Date.now() + Number(process.env.FOR ?? 150) * 1000; let done = 0;
for (let i = 0; i < n && Date.now() < stop; i++) { done = i + 1;
  const v = how === "alone" ? null : await open(), a = how === "alone" ? null : await open();
  if (a) { await a.p.goto(S + "/pw"); await a.p.locator("[name=email]").fill(`p${i}@example.com`); if (how !== "nopassword") await a.p.locator("[name=password]").fill("test-pass-" + i); await a.p.locator("button").click(); await a.p.waitForURL("**/done"); }
  const w = await open(); await w.p.goto(S + "/link"); if (how === "settled") await w.p.waitForTimeout(500 + Math.random() * 100); else await w.p.waitForTimeout(Math.random() * 700);
  await w.p.locator("[name=email]").fill(`l${i}@example.com`); if (how === "settled") await w.p.waitForTimeout(3000);
  await w.p.locator("button").click(); const ok = await w.p.waitForURL("**/done", { timeout: 2500 }).then(() => 1, () => 0);
  const k = ok ? "went on" : "STUCK"; sum[k] = (sum[k] ?? 0) + 1; if (!ok) console.log(i, JSON.stringify(await w.p.evaluate(() => window.__l)));
  for (const x of [w, a, v]) if (x) await x.c.close();
}
console.log(how, done, JSON.stringify(sum)); await b.close(); srv.close();
