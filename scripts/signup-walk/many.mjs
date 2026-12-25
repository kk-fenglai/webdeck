// many.mjs <engine> <attempts> <pages at once> <walk|random>: asks for sign-in mails, says how each attempt that is not sent ended
import { loadavg } from "node:os"; const require_load = () => loadavg()[0].toFixed(1);
import { createRequire } from "node:module"; import { readFileSync, existsSync } from "node:fs";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core");
const { SITE, SENT, EXE_CHROMIUM } = process.env, [engine, n, wide, how] = process.argv.slice(2);
const b = await pw[engine].launch({ executablePath: engine === "chromium" ? EXE_CHROMIUM : undefined }), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let next = 0; const sum = {}, stop = Date.now() + Number(process.env.FOR ?? 200) * 1000;
async function one(i) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "zh-CN" }), p = await ctx.newPage(), log = [], t0 = Date.now(), T = () => Date.now() - t0;
  if (how === "filter") await ctx.route((u) => u.origin !== SITE, (r) => r.abort());
  await ctx.addCookies([["lang", "zh"], ["tz", "Asia/Shanghai"]].map(([name, value]) => ({ name, value, url: SITE })));
  await p.addInitScript(() => { window.__l = []; const l = (e) => window.__l.push(`${e.type}@${Math.round(performance.now())} on ${e.target?.tagName ?? "?"}${e.type === "invalid" ? " value=" + JSON.stringify(e.target.value) : ""}`); for (const t of ["mousedown", "mouseup", "click", "submit", "invalid", "input", "reset"]) document.addEventListener(t, l, true); });
  p.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/login")) log.push(`${r.headers()["next-action"] ? "action" : "native"} post ${T()}`); });
  p.on("response", (r) => { if (r.request().method() === "POST" && r.url().includes("/login")) log.push(`answer ${r.status()} ${r.headers()["x-action-redirect"] ?? r.headers().location ?? ""} ${T()}`); });
  p.on("requestfailed", (r) => { if (r.method() === "POST") log.push(`post failed ${r.failure()?.errorText} ${T()}`); }); p.on("pageerror", (e) => log.push("ERROR " + String(e).slice(0, 120)));
  const to = `n${i}-${engine}-${how}-${process.pid}@example.com`;
  if (how !== "random") { await p.goto(`${SITE}/login?mode=link`, { waitUntil: "load", timeout: 60000 }); await p.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {}); }
  else { await p.goto(`${SITE}/login?mode=link`, { waitUntil: "commit" }); await p.locator("form button[type=submit]").waitFor(); await sleep(Math.random() * 1500); }
  const alive = await p.evaluate(() => Object.keys(document.querySelector("form")).some((k) => k.startsWith("__reactProps")));
  await p.locator("input[name=email]").fill(to); await p.locator("form button[type=submit]").click();
  let ok = false; for (const end = Date.now() + 20000; Date.now() < end && !(ok = p.url().includes("sent=1")); await sleep(100));
  const arrived = readFileSync(process.env.GOT, "utf8").split("\n").filter((l) => l.includes(to)).length, mails = (existsSync(SENT) ? readFileSync(SENT, "utf8") : "").split("\n").filter((l) => l.includes(to)).length;
  const key = `${ok ? "sent" : "STUCK"}, ${alive ? "alive" : "not alive yet"}, ${mails} mail, server got ${arrived}, ${log[0]?.split(" ")[0] ?? "no"} post`; sum[key] = (sum[key] ?? 0) + 1;
  if (!ok || mails !== 1 || arrived !== 1) console.log("  !!", i, key, JSON.stringify(await p.evaluate(() => ({ at: location.search, value: document.querySelector("input[name=email]")?.value, alert: document.querySelector("[role=alert]")?.textContent, off: document.querySelector("form button[type=submit]")?.disabled, l: window.__l })).catch(String)).slice(0, 900), log.join("; "));
  await ctx.close();
}
await Promise.all(Array.from({ length: Number(wide) }, async () => { while (next < Number(n) && Date.now() < stop) { const i = next++; await one(i).catch((e) => { sum["broke: " + String(e).slice(0, 80)] = (sum["broke: " + String(e).slice(0, 80)] ?? 0) + 1; }); } }));
console.log("load", require_load()); console.log(engine, how, "done", next, JSON.stringify(sum)); await b.close();
