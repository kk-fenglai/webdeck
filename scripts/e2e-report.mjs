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
const base = (process.env.E2E_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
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
const deckFrame = (p) => p.frameLocator("main iframe");
const tool = (p, name) => p.getByRole("group", { name: "工具" }).getByRole("button", { name, exact: true });
const dataPanel = (p) => p.locator("section[aria-label='数据']");

/** A turn is over when the studio composer is no longer busy; a failed turn shows 未完成. */
async function finished(p) {
  await p.locator('form[aria-busy="false"]').waitFor();
  assert(!(await p.getByText("未完成").count()), "the turn failed (未完成 shown in the chat)");
}

/** Creates a report from the /home composer (sentence plus files); the studio sends the sentence as its first turn. */
async function newReport(p, message, files = []) {
  await p.goto(`${base}/home`);
  await p.getByRole("group", { name: "类型" }).getByRole("button", { name: "汇报", exact: true }).click();
  if (files.length) await p.locator('form#new input[type="file"]').setInputFiles(files);
  await p.getByLabel("要做什么").fill(message);
  await p.getByRole("button", { name: "发送", exact: true }).click();
  const noDepartment = p.getByText("先在 设置 → 部门 里建部门");
  await noDepartment.or(p.getByRole("button", { name: "开始", exact: true })).first().waitFor();
  if (await noDepartment.count()) {
    await p.goto(`${base}/settings/departments`);
    await p.getByLabel("新部门名称").fill("销售部");
    await p.getByRole("button", { name: "添加部门" }).click();
    await p.getByLabel("部门名称").first().waitFor();
    ok("created a department");
    return newReport(p, message, files);
  }
  await p.getByRole("button", { name: "开始", exact: true }).click();
  await p.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  return p.url().split("/").pop();
}

try {
  // log in
  await page.goto(`${base}/login`);
  await page.locator('input[name="email"]').fill(email);
  await page.getByRole("button", { name: /^(用邮箱继续|Continue with Email)$/ }).click();
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  ok("logged in");

  // new report from /home with the spreadsheet; the studio sends the sentence on arrival.
  // firstSlideMs starts when that first turn is sent (the chat request), as it did when the turn was sent from
  // the studio: the upload and the studio's page load are not part of it.
  let sentAt = 0;
  const onChat = (r) => { if (!sentAt && /\/api\/reports\/[^/]+\/chat/.test(r.url())) sentAt = Date.now(); };
  page.on("request", onChat);
  const deckId = await newReport(page, "明天给老板做 Q3 汇报", [fixture]);
  ok(`created report ${deckId}`);
  await page.getByText("report-source.xlsx").first().waitFor();
  ok("report-source.xlsx is attached");

  await thumbs(page).first().waitFor();
  page.off("request", onChat);
  assert(sentAt, "the studio never sent the first turn");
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
  await tool(page, "数据").click();
  const panel = dataPanel(page);
  const input = panel.getByLabel("7月收入");
  await input.waitFor();
  const before = await frame.locator('section.slide[data-index="3"]').textContent();
  assert(!before.includes("430"), "slide 3 already shows 430");
  await input.fill("430");
  await input.press("Enter");
  await panel.getByText("手动修改").waitFor();
  await page.waitForFunction(() => document.querySelector("main iframe")?.contentDocument?.querySelector('section.slide[data-index="3"]')?.textContent?.includes("430"));
  ok("manual edit shows in the preview (slide 3 now has 430)");

  // AI rewrites slide 3 and the edited value survives
  await tool(page, "AI").click();
  await page.getByPlaceholder("说一句话让 AI 改，或拖入文件…").fill("标题改得更短");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.locator("section[aria-label='对话']").getByText("标题改得更短", { exact: true }).waitFor(); // sent: the button reads 生成中… from here
  await finished(page);
  await tool(page, "数据").click();
  assert((await panel.getByLabel("7月收入").inputValue()).includes("430"), "edited value lost after the AI turn");
  assert((await frame.locator('section.slide[data-index="3"]').textContent()).includes("430"), "preview lost the edited value");
  ok("edited value 430 kept after the AI rewrote slide 3");

  // submit, publish
  await page.getByRole("button", { name: "提交", exact: true }).click();
  await page.getByText("已提交").first().waitFor();
  ok("submitted");

  await page.getByRole("button", { name: "分享", exact: true }).click();
  await page.getByRole("button", { name: /^发布/ }).click();
  const link = page.locator("a[href*='/p/']").first();
  await link.waitFor();
  // the app may print its own configured origin (localhost); open the same path on the server under test
  const href = base + new URL(await link.getAttribute("href"), base).pathname;
  ok(`published ${href}`);

  // the public page
  const pub = await context.newPage();
  await pub.goto(href);
  const source = await (await pub.request.get(href)).text();
  assert(source.includes("430"), "the public page does not show the edited value");
  for (const inner of ["webdeck-data", "report-source.xlsx"]) assert(!source.includes(inner), `the public page's source has ${inner}`);
  ok("public page shows the edited value, and its source has no data copy or source file name");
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
  // close as soon as the first bytes of the chat stream arrive: the server has started and has about a second to go
  const cdp = await context.newCDPSession(second);
  await cdp.send("Network.enable");
  const chatRequests = new Set();
  const streaming = new Promise((resolve) => {
    cdp.on("Network.requestWillBeSent", (e) => { if (e.request.url.includes("/chat")) chatRequests.add(e.requestId); });
    cdp.on("Network.dataReceived", (e) => { if (chatRequests.has(e.requestId)) resolve(); });
  });
  const id2 = await newReport(second, "明天给老板做 Q3 汇报");
  await streaming;
  await second.close();
  await new Promise((r) => setTimeout(r, 3000));
  const check = await context.newPage();
  await check.goto(`${base}/reports/${id2}`);
  await check.getByText("明天给老板做 Q3 汇报").first().waitFor();
  await check.getByRole("button", { name: "更多" }).click();
  await check.getByRole("menuitem", { name: "版本", exact: true }).click();
  await check.getByRole("dialog").waitFor();
  assert(await check.getByText("每轮对话结束会保存一个版本。").count(), "the interrupted report has a saved version");
  await check.keyboard.press("Escape");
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
