import { encode } from "next-auth/jwt";
import * as playwright from "playwright-core";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { publications } from "../../apps/web/lib/db/schema";

const side = process.env.SIDE!, engine = process.argv[2] as "chromium" | "firefox" | "webkit";
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", CHECKS = 13, WINDOWS = 4;
/** What has to go wrong on the version before the fix, and nothing else. */
const WRONG_BEFORE = ["the link leads", "the www address", "the mail address", "the price", "the chart", "the code", "Bottleneck stays"];
const failed: string[] = []; let ran = 0;
const token = await encode({ token: { sub: "a", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
// Firefox offers what was typed before, and that takes a press now and then
const browser = await playwright[engine].launch(engine === "firefox" ? { firefoxUserPrefs: { "browser.formfill.enable": false } } : {});

for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"] as const) {
  const zh = l === "zh", phone = view === "phone", L = (a: string, b: string) => (zh ? a : b), c = `${l}-${view}`, id = `${engine}-${c}`;
  const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (!ok) failed.push(name); console.log(ok ? "ok" : "red", `${side} ${engine} ${c}: ${name}`, ok ? "" : JSON.stringify(more)?.slice(0, 600)); };
  const look = { viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, ...(engine === "firefox" ? {} : { isMobile: phone }), locale: zh ? "zh-CN" : "en-US", reducedMotion: "reduce" as const };
  const ctx = await browser.newContext(look);
  await ctx.addCookies([[COOKIE, token], ["lang", l], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  let page = await ctx.newPage(); page.setDefaultTimeout(30_000);
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const shot = async (name: string) => {
    await page.waitForTimeout(300);
    const jpg = await page.screenshot({ type: "jpeg", quality: 75 });
    console.log(jpg.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${name}-${c}-${engine}-${side} ${i} ${d}`).join("\n"));
  };
  try {
    await page.goto(`${SITE}/slides/${id}?tab=languages`, { waitUntil: "load" });
    const box = page.locator("dialog[open]");
    await box.waitFor(); await page.waitForTimeout(1000);
    await box.locator("select[name=lang]").selectOption("de");
    await box.getByRole("button", { name: L("翻译", "Translate"), exact: true }).click();
    await box.getByText(L("已生成 Deutsch 版本。", "Deutsch version generated."), { exact: true }).waitFor();
    await page.waitForTimeout(1000);
    await box.locator("form button", { hasText: L("把语言版本同步到线上链接", "Push language versions to the live link") }).click();
    await page.waitForURL(/done=published/);
    await shot("window");

    const [pub] = await db.select().from(publications).where(eq(publications.deckId, id));
    // the customer has a browser of their own and no account; the studio stays open
    const customer = await browser.newContext(look);
    page = await customer.newPage(); page.setDefaultTimeout(30_000); page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${SITE}/p/${pub.slug}?lang=de`, { waitUntil: "load" });
    const slides = page.frameLocator("iframe"), first = slides.locator("section").first();
    await slides.locator("h1").waitFor(); await page.waitForTimeout(800);
    const text = (await first.innerText()).replace(/\s+/g, " ");
    check("the page is the German one", text.includes("DE "), text);
    check("the heading has the fixed word", /Thermoskanne/.test(await slides.locator("h1").innerText()));
    check("the link reads the fixed word", (await slides.locator("a", { hasText: /Thermoskanne ?(资料|documents)/ }).count()) === 1, text);
    check("the price", /1[.,]20?\b/.test(text) && !/Missing data|缺少数据|\{\{/.test(text), text);
    check("the code", (await first.locator("code").innerText()) === "bottle-保温杯", text);
    check("Bottleneck stays", text.includes(L("Bottleneck", "bottleneck")), text);
    check("the www address", (await slides.locator('a[href^="http://www."]').getAttribute("href").catch(() => ""))?.startsWith("http://www.bottle.example/") === true && text.includes(L("www.bottle.example/保温杯", "www.bottle.example/bottle")), text);
    check("the mail address", (await slides.locator('a[href^="mailto:"]').getAttribute("href")) === "mailto:bottle@bottle.example", text);
    await shot("first");
    const [opened] = await Promise.all([page.waitForEvent("popup"), slides.locator("a", { hasText: /资料|documents/ }).click()]);
    await opened.waitForLoadState();
    check("the link leads", (await opened.locator("h1").innerText()) === "the right page", opened.url());
    await opened.close();
    const chart = slides.locator("figure.wd-chart svg").first(), second = slides.locator("section").nth(1);
    await second.scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
    const said = (await second.innerText()).replace(/\s+/g, " ");
    check("the chart", (await slides.locator("figure.wd-chart").count()) === 1 && (await chart.innerHTML()).includes("500") && !/Missing|缺少|\{\{/.test(said), said);
    check("its heading has the fixed word", said.includes("Thermoskanne"), said);
    await shot("chart");
    check("nothing sticks out at the side", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await customer.close();
  } catch (e) { console.log(`broke off ${engine} ${c}`, String(e).slice(0, 900)); await shot("broke"); }
  check("no error on the page", errors.length === 0, errors);
  await ctx.close();
}
await browser.close();
const want = side === "after" ? [] : WRONG_BEFORE, names = [...new Set(failed)].sort();
const right = ran === CHECKS * WINDOWS && JSON.stringify(names) === JSON.stringify([...want].sort());
console.log(`walk ${side} ${engine}: expected ${CHECKS * WINDOWS}, ran ${ran}, passed ${ran - failed.length}; red: ${names.join(", ") || "none"}; ${right ? "as it should be" : "NOT as it should be"}`);
process.exit(right ? 0 : 1);
