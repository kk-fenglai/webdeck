// Temporary: one press on "send the sign-in link", many times. press.mts <base | nologin | hold | pause> <lane>
// base: someone signs in with a password in another window first, then a new window sends move, press and release at once. Each other way differs from it in one thing.
import { createRequire } from "node:module";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, truncateSync } from "node:fs";
import { company, PASSWORD } from "./seed.mts";
/* eslint-disable @typescript-eslint/no-explicit-any */
const [how, lane] = process.argv.slice(2), wire = process.env.DEBUG_FILE!;
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url)), SITE = "http://localhost:3000";
const c = await company(`press-${how}-${lane}`, "zh"), stop = Date.now() + Number(process.env.FOR) * 1000, lost: string[] = [];
const lines = (file: string, to: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.includes(to)).length : 0);
/** The browser's log from a place in it on. */
const from = (start: number) => { const f = openSync(wire, "r"), b = Buffer.alloc(statSync(wire).size - start); readSync(f, b, 0, b.length, start); closeSync(f); return b.toString("utf8"); };
let n = 0, odd = 0;
for (let round = 0; Date.now() < stop; round++) {
  const browser = await web("playwright-core").firefox.launch();
  const device = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Shanghai", locale: "zh-CN", hasTouch: true });
    await context.route((u: URL) => u.origin !== SITE, (route: any) => route.abort());
    await context.addInitScript(() => { const l: string[] = (window as any).walkSaw = []; for (const e of ["pointermove", "pointerdown", "mousedown", "pointerup", "mouseup", "click", "submit", "focus", "blur"]) window.addEventListener(e, (x) => l.push(`${e} on ${(x.target as Element)?.tagName ?? "window"} at ${Math.round(performance.now())}`), true); });
    await context.addCookies([["lang", "zh"], ["tz", "Asia/Shanghai"]].map(([name, value]) => ({ name, value, url: SITE })));
    const page = await context.newPage(); page.setDefaultTimeout(20_000);
    const settle = () => page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    return { context, page, settle, go: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); await settle(); } };
  };
  for (let i = 0; i < 12 && Date.now() < stop; i++) {
    const w = await device(), other = await device(), to = `press-${how}-${lane}-${round}-${i}@example.com`;
    await other.go("/login");
    if (how !== "nologin") {
      await other.page.locator("input[name=email]").fill(c.email("cai")); await other.page.locator("input[name=password]").fill(PASSWORD);
      await other.page.locator("form button[type=submit]").click({ delay: 80 });
      if (!await other.page.waitForURL("**/home", { timeout: 20_000 }).then(() => true, () => false)) { odd++; await w.context.close(); await other.context.close(); continue; }
      await other.settle();
    }
    const v = await device(); await v.go("/login?mode=link"); await v.page.locator("input[name=email]").fill(to);
    if (how === "pause") await v.page.waitForTimeout(1000);
    const at = statSync(wire).size, button = v.page.locator("form button[type=submit]");
    await button.click(how === "hold" ? { delay: 80 } : {}); n++;
    if (!await v.page.waitForURL("**/login?sent=1", { timeout: 6_000 }).then(() => true, () => false)) {
      const saw = await v.page.evaluate(() => (window as any).walkSaw).catch(String);
      lost.push(`LOST ${how} ${lane} ${round}/${i}: posts ${lines(process.env.GOT!, to)}, mails ${lines(process.env.SENT!, to)}, ${JSON.stringify(saw)}`);
      const log = from(at).split("\n").filter((l) => !/setInitScripts|Runtime\.|Network\.|callFunction/.test(l)).slice(0, 26);
      if (lost.length <= 3) lost.push(...log.map((l) => `   WIRE ${l.slice(11, 24)} ${l.slice(24, 290)}`));
    }
    for (const x of [v, other, w]) await x.context.close();
  }
  await browser.close(); truncateSync(wire);
}
console.log(`PRESSED ${how} ${lane}: ${n}, lost ${lost.filter((l) => l.startsWith("LOST")).length}, sign-ins that did not work ${odd}`);
for (const l of lost) console.log(l);
process.exit(0);
