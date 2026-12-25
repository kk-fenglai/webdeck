// Temporary: one press on "send the sign-in link", many times. press.mts <group> <lane>
// Someone signs in with a password in one window. Then a new window asks for a link and presses at once. Each group differs in one thing.
import { createRequire } from "node:module";
import { company, PASSWORD } from "./seed.mts";
/* eslint-disable @typescript-eslint/no-explicit-any */
const [how, lane] = process.argv.slice(2);
const engine = how === "chromium" || how === "webkit" ? how : "firefox";
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url)), SITE = "http://localhost:3000";
const c = await company(`press-${how}-${lane}`, "zh"), stop = Date.now() + Number(process.env.FOR) * 1000, lost: string[] = [];
let n = 0, odd = 0;
for (let round = 0; Date.now() < stop; round++) {
  const browser = await web("playwright-core")[engine].launch(how === "nohistory" ? { firefoxUserPrefs: { "browser.formfill.enable": false } } : {});
  const device = async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Shanghai", locale: "zh-CN", hasTouch: true });
    await context.route((u: URL) => u.origin !== SITE, (route: any) => route.abort());
    await context.addInitScript(() => { const l: string[] = (window as any).walkSaw = []; for (const e of ["mousedown", "mouseup", "click", "submit"]) window.addEventListener(e, (x) => l.push(`${e} on ${(x.target as Element)?.tagName} at ${Math.round(performance.now())}`), true); });
    await context.addCookies([["lang", "zh"], ["tz", "Asia/Shanghai"]].map(([name, value]) => ({ name, value, url: SITE })));
    const page = await context.newPage(); page.setDefaultTimeout(20_000);
    const settle = () => page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    return { context, page, settle, go: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load", timeout: 60_000 }); await settle(); } };
  };
  for (let i = 0; i < 12 && Date.now() < stop; i++) {
    const other = await device(), email = other.page.locator("input[name=email]");
    await other.go("/login");
    await email.fill(c.email("cai")); await other.page.locator("input[name=password]").fill(PASSWORD);
    // this press is not what is measured, so it waits
    await other.page.waitForTimeout(1000);
    await other.page.locator("form button[type=submit]").click({ delay: 80 });
    if (!await other.page.waitForURL("**/home", { timeout: 20_000 }).then(() => true, () => false)) { odd++; await other.context.close(); continue; }
    await other.settle();
    const v = await device(), field = v.page.locator("input[name=email]"), to = how === "fresh" ? `press-${lane}-${round}-${i}@example.com` : c.email("cai");
    await v.go("/login?mode=link");
    if (how === "off" || how === "email") await field.evaluate((e: HTMLInputElement, as: string) => { e.setAttribute("autocomplete", as); }, how);
    if (how.startsWith("typed")) await field.pressSequentially(to, { delay: 30 }); else await field.fill(to);
    if (how === "typedpause") await v.page.waitForTimeout(1000);
    await v.page.locator("form button[type=submit]").click({ delay: 80 }); n++;
    if (!await v.page.waitForURL("**/login?sent=1", { timeout: 6_000 }).then(() => true, () => false)) lost.push(`LOST ${how} ${lane} ${round}/${i}: ${JSON.stringify(await v.page.evaluate(() => (window as any).walkSaw).catch(String))}`);
    for (const x of [v, other]) await x.context.close();
  }
  await browser.close();
}
console.log(`PRESSED ${how} ${lane}: ${n}, lost ${lost.length}, sign-ins that did not work ${odd}`);
for (const l of lost.slice(0, 12)) console.log(l);
process.exit(0);
