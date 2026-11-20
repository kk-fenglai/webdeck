#!/usr/bin/env node
// End-to-end check of the report studio in a real browser, against a running dev server with WEBDECK_AI_MOCK=1.
//   E2E_EMAIL=... E2E_PASSWORD=... [E2E_BASE_URL=http://host:3000] [CHROMIUM_PATH=/path/to/chrome] node scripts/e2e-report.mjs
// The account must be an org admin (it creates a department if none exists). Screenshots go to E2E_OUT (default: a temp dir).
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = (process.env.E2E_BASE_URL ?? "http://100.79.95.29:3000").replace(/\/$/, "");
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
if (!email || !password) { console.error("Set E2E_EMAIL and E2E_PASSWORD."); process.exit(2); }
const out = resolve(process.env.E2E_OUT ?? join(tmpdir(), "webdeck-e2e-report"));
mkdirSync(out, { recursive: true });
const fixture = join(root, "examples/fixtures/report-source.xlsx");
const TIMEOUT = 30_000;

let step = 0;
const ok = (msg) => console.log(`ok ${++step}  ${msg}`);
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
context.setDefaultTimeout(TIMEOUT);
// the studio's texts are checked in Chinese
await context.addCookies([{ name: "lang", value: "zh", url: base }]);
const page = await context.newPage();
const thumbs = (p) => p.locator('nav[aria-label="页面"] button');
const deckFrame = (p) => p.frameLocator("section[aria-label='预览'] iframe");

/** A turn is over when the send button is back (it reads 生成中… meanwhile); a failed turn shows 未完成. */
async function finished(p) {
  await p.getByRole("button", { name: "发送", exact: true }).waitFor();
  assert(!(await p.getByText("未完成").count()), "the turn failed (未完成 shown in the chat)");
}

async function newReport(p) {
  await p.goto(`${base}/reports/new`);
  if (await p.getByText("还没有部门").count()) {
    await p.goto(`${base}/settings/departments`);
    await p.getByLabel("新部门名称").fill("销售部");
    await p.getByRole("button", { name: "添加部门" }).click();
    await p.getByLabel("部门名称").first().waitFor();
    await p.goto(`${base}/reports/new`);
    ok("created a department");
  }
  await p.getByRole("button", { name: "开始", exact: true }).click();
  await p.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  return p.url().split("/").pop();
}

try {
  // log in
  await page.goto(`${base}/login`);
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  ok("logged in");

  // new report
  const deckId = await newReport(page);
  ok(`created report ${deckId}`);

  // attach the spreadsheet, ask for the Q3 report
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await page.getByText("report-source.xlsx").first().waitFor();
  await page.waitForFunction(() => !document.body.innerText.includes("上传中"));
  assert(!(await page.getByText("读取失败").count()), "spreadsheet could not be read");
  ok("uploaded report-source.xlsx");

  await page.getByPlaceholder("说一句话让 AI 改，或拖入文件…").fill("明天给老板做 Q3 汇报");
  const sentAt = Date.now();
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await thumbs(page).first().waitFor();
  const firstSlideMs = Date.now() - sentAt;
  ok(`first slide appeared`);
  await finished(page);
  ok("stream done");

  assert((await thumbs(page).count()) === 8, "expected 8 slides");
  const frame = deckFrame(page);
  assert((await frame.locator("figure.wd-chart").count()) >= 1, "no .wd-chart in the preview");
  assert((await frame.locator(".wd-todo").count()) >= 1, "no .wd-todo in the preview");
  ok("8 slides, a chart and a 待补充 marker");

  // edit a number on slide 3 in the data panel
  await thumbs(page).nth(2).click();
  const panel = page.getByRole("complementary", { name: "数据" });
  const input = panel.getByLabel("7月收入");
  await input.waitFor();
  const before = await frame.locator('section.slide[data-index="3"]').textContent();
  assert(!before.includes("430"), "slide 3 already shows 430");
  await input.fill("430");
  await input.press("Enter");
  await panel.getByText("手动修改").waitFor();
  await page.waitForFunction(() => document.querySelector("section[aria-label='预览'] iframe")?.contentDocument?.querySelector('section.slide[data-index="3"]')?.textContent?.includes("430"));
  ok("manual edit shows in the preview (slide 3 now has 430)");

  // AI rewrites slide 3 and the edited value survives
  await page.getByPlaceholder("说一句话让 AI 改，或拖入文件…").fill("标题改得更短");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.locator("section[aria-label='对话']").getByText("标题改得更短", { exact: true }).waitFor(); // sent: the button reads 生成中… from here
  await finished(page);
  assert((await panel.getByLabel("7月收入").inputValue()).includes("430"), "edited value lost after the AI turn");
  assert((await frame.locator('section.slide[data-index="3"]').textContent()).includes("430"), "preview lost the edited value");
  ok("edited value 430 kept after the AI rewrote slide 3");

  // submit, publish
  await page.getByRole("button", { name: "提交", exact: true }).click();
  await page.getByText("已提交").first().waitFor();
  ok("submitted");

  await page.getByRole("button", { name: "共享", exact: true }).click();
  await page.getByRole("button", { name: /^发布/ }).click();
  const link = page.locator("a[href*='/p/']").first();
  await link.waitFor();
  // the app may print its own configured origin (localhost); open the same path on the server under test
  const href = base + new URL(await link.getAttribute("href"), base).pathname;
  ok(`published ${href}`);

  // the public page
  const pub = await context.newPage();
  await pub.goto(href);
  const dataJson = await pub.locator("script#webdeck-data").textContent();
  assert(dataJson, "#webdeck-data missing on the public page");
  const embedded = JSON.parse(dataJson);
  const edited = Object.values(embedded.values ?? {}).find((v) => v && v.edited);
  assert(edited && edited.value === 430 && edited.edited.original === 420, "published data has no edited record for 7月收入 (420 -> 430)");
  ok("public page has #webdeck-data with an edited value");
  await pub.close();

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "zh-CN" });
  const pp = await phone.newPage();
  await pp.goto(href);
  await pp.evaluate(() => document.fonts.ready);
  const wide = await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(wide <= 1, `public page scrolls sideways on a phone by ${wide}px`);
  const shot = join(out, "report-phone.png");
  await pp.screenshot({ path: shot, fullPage: true });
  await phone.close();
  ok(`phone screenshot ${shot}`);

  // interruption: close the page mid-stream, nothing may be saved
  const second = await context.newPage();
  const id2 = await newReport(second);
  // close as soon as the first bytes of the chat stream arrive: the server has started and has about a second to go
  const cdp = await context.newCDPSession(second);
  await cdp.send("Network.enable");
  const chatRequests = new Set();
  const streaming = new Promise((resolve) => {
    cdp.on("Network.requestWillBeSent", (e) => { if (e.request.url.includes("/chat")) chatRequests.add(e.requestId); });
    cdp.on("Network.dataReceived", (e) => { if (chatRequests.has(e.requestId)) resolve(); });
  });
  await second.getByPlaceholder("说一句话让 AI 改，或拖入文件…").fill("明天给老板做 Q3 汇报");
  await second.getByRole("button", { name: "发送", exact: true }).click();
  await streaming;
  await second.close();
  await new Promise((r) => setTimeout(r, 3000));
  const check = await context.newPage();
  await check.goto(`${base}/reports/${id2}`);
  await check.getByText("明天给老板做 Q3 汇报").first().waitFor();
  // the versions button reads 版本 while there is no version, 第 N 版 once one is saved
  assert(await check.getByRole("button", { name: "版本", exact: true }).count(), "the interrupted report has a saved version");
  assert((await thumbs(check).count()) === 0, "interrupted turn left slides behind");
  assert(await check.getByText("未完成").count(), "interrupted turn is not marked as failed");
  ok("interrupted stream saved nothing (no version, no slides, turn marked 未完成)");
  await check.close();

  console.log(`\nfirstSlideMs=${firstSlideMs}`);
  assert(firstSlideMs < 3000, `firstSlideMs ${firstSlideMs} is not under 3000`);
  console.log("e2e passed");
} catch (e) {
  console.error(e.message ?? e);
  await page.screenshot({ path: join(out, "failure.png") }).catch(() => {});
  console.error(`screenshot: ${join(out, "failure.png")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
