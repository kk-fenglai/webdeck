// notice.mts    What WebKit reports in the studio at the width of a phone, step by step. No file is sent.
import { encode } from "next-auth/jwt";
import { webkit } from "playwright-core";
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token";
const token = await encode({ token: { sub: "a", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
const browser = await webkit.launch();
for (const lang of ["zh", "en"]) for (const time of [1, 2, 3]) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await ctx.addCookies([[COOKIE, token], ["lang", lang], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await ctx.newPage();
  let errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  const said = async (step: string) => { await page.waitForTimeout(1500); console.log(`notice ${lang} ${time} ${step}:`, errors.length ? JSON.stringify(errors) : "none"); errors = []; };
  await page.goto(`${SITE}/slides/${lang}-phone`);
  await said("the page is open");
  await page.locator("header button").last().click();
  await said("the chat is open");
  await ctx.close();
}
await browser.close();
process.exit(0);
