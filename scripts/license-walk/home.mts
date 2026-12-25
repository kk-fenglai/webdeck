import { chromium } from "playwright-core";

const side = process.env.SIDE!, OPEN = /开源|open[- ]?source|\bMIT\b/i;
const browser = await chromium.launch();
let passed = 0, ran = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", name, JSON.stringify(more)); };
for (const lang of ["zh", "en"]) for (const [view, width, height, scale] of [["desktop", 1366, 900, 1], ["phone", 390, 844, 2]] as const) {
  const name = `${side}-${view}-${lang}`;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: "reduce" });
  await context.addCookies([{ name: "lang", value: lang, url: "http://localhost:3000" }]);
  const page = await context.newPage();
  await page.goto("http://localhost:3000/", { waitUntil: "networkidle" });
  await page.locator(".faq-btn").last().click();
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 150)); }
    scrollTo(0, 0);
    await document.fonts.ready;
  });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1000);
  const said = (await page.locator("body").innerText()).split("\n").filter((l) => OPEN.test(l));
  check(`${name}: it says open source or MIT only before`, side === "after" ? said.length === 0 : said.length > 0, said);
  check(`${name}: nothing sticks out sideways`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log("FACTS", name, JSON.stringify(await page.locator(".hero-facts > span").evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return [e.textContent, Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; }))));
  console.log("ANSWER", name, JSON.stringify(await page.locator(".faq-btn").last().evaluate((b) => (b.parentElement!.closest("div")!.textContent))));
  const jpg = await page.screenshot({ fullPage: true, type: "jpeg", quality: 72 });
  jpg.toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${name} ${i} ${d}`));
  await context.close();
}
await browser.close();
console.log(`home page: ran ${ran}, passed ${passed}, expected 8`);
process.exit(ran === 8 && passed === 8 ? 0 : 1);
