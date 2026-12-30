// Run against a local dev server. Intercept every POST so no mail is sent.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const [base, shots] = process.argv.slice(2);
assert(base && ["localhost", "127.0.0.1"].includes(new URL(base).hostname), "Pass the local server URL");
if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const lang of ["zh", "en"]) for (const mobile of [false, true]) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const page = await browser.newPage({ viewport });
    await page.context().addCookies([{ name: "lang", value: lang, url: base }]);
    const posts = [];
    await page.route("**/*", route => {
      const request = route.request();
      if (request.method() !== "POST") return route.continue();
      if (new URL(request.url()).pathname === "/login") posts.push(request.postData() ?? "");
      return route.abort();
    });
    const label = lang + (mobile ? "-mobile" : "-desktop");
    const capture = async state => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (shots) await page.screenshot({ path: `${shots}/${label}-${state}.png`, fullPage: true, style: "nextjs-portal {display:none}" });
    };
    const email = page.locator('input[name="email"]'), password = page.locator('input[name="password"]');
    const send = page.locator('button[value="link"]');
    await page.goto(base + "/api/auth/signin?callbackUrl=%2Finvite%2F7", { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: lang === "zh" ? "登录 Allpage" : "Sign in to Allpage" }).waitFor();
    assert.equal(await password.count() + await send.count(), 0);
    await capture("first");
    const proceed = page.getByRole("button", { name: lang === "zh" ? "用邮箱继续" : "Continue with Email" });
    await proceed.click();
    assert.equal(await password.count(), 0);
    await email.fill("lin@example.com");
    await proceed.click();
    await password.waitFor();
    assert.equal(await email.inputValue(), "lin@example.com");
    assert.equal(posts.length, 0);
    await capture("password");
    await send.focus();
    await capture("link");
    if (!mobile) await password.fill("omit-this-marker");
    await Promise.all([page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === "/login"), send.click()]);
    assert.equal(posts.length, 1);
    assert.ok(posts[0].includes("lin@example.com") && posts[0].includes("/invite/7") && !posts[0].includes("omit-this-marker"));
    await page.goto(base + "/login?oauth=other-way&by=google", { waitUntil: "networkidle" });
    await password.waitFor();
    await page.getByRole("alert").filter({ hasText: "Google" }).waitFor();
    await capture("conflict");
    await page.close();
    console.log("ok", label);
  }
} finally {
  await browser.close();
}
