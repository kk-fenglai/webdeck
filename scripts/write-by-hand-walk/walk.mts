// Temporary: writing slides without any AI, in a real Chromium against a production build. `now` is main, `after` main with after.patch, which is
// a look at the plan and not a finished change.   walk.mts now | after
import { appendFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { deckMessages, decks, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import { TEXTS } from "./texts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { encode } = web("next-auth/jwt");
const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", state = process.argv[2] as "now" | "after", after = state === "after";
let ran = 0, passed = 0, broke = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${state}: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 900)); };
const note = (what: string, more: unknown) => console.log(`note ${state}: ${what}:`, typeof more === "string" ? more : JSON.stringify(more));
const until = async (ok: () => Promise<boolean> | boolean, ms = 15_000) => { for (const end = Date.now() + ms; ;) { if (await ok()) return true; if (Date.now() >= end) return false; await new Promise((r) => setTimeout(r, 100)); } };
const flat = (s: string) => s.replace(/\s/g, "");
const want = (t: string) => flat(t.split("\n").filter((l) => !/^---\s*$/.test(l)).join(""));

await db.insert(users).values(["ann", "ben", "cat"].map((id) => ({ id, email: `${id}@example.com`, name: `${id} lin`, lang: "zh" as const })));
await db.insert(orgs).values({ id: "o", slug: "o", name: "示例公司" });
await db.insert(members).values([{ orgId: "o", userId: "ann", role: "admin" as const }, { orgId: "o", userId: "ben", role: "admin" as const }, { orgId: "o", userId: "cat", role: "member" as const }]);
const seed = async (id: string, more: Partial<typeof decks.$inferInsert> = {}) => { await db.insert(decks).values({ id, orgId: "o", ownerId: "ann", kind: "slides", title: "安全培训", lang: "zh-CN", theme: "light", markdown: "", visibility: "org", ...more }); return `/slides/${id}`; };
const saved = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0].markdown;

const browser = await web("playwright-core").chromium.launch();
async function device(who: string, phone: boolean) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: phone ? 2 : 1, colorScheme: "light", locale: "zh-CN", timezoneId: "Asia/Shanghai", permissions: ["clipboard-read", "clipboard-write"], ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  await context.route((u: URL) => u.origin !== SITE, (r: any) => r.abort());
  const session = await encode({ token: { sub: who }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
  await context.addCookies([["lang", "zh"], ["tz", "Asia/Shanghai"], [COOKIE, session]].map(([name, value]) => ({ name, value, url: SITE })));
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (e: any) => note("page error", String(e).slice(0, 300)));
  const name = phone ? "手机390" : "电脑1440";
  const tools = page.locator('aside[aria-label="工具"]'), box = tools.locator("textarea:not([placeholder^='说一句'])");
  return {
    context, page, name, tools, box,
    go: async (path: string) => { await page.goto(SITE + path, { waitUntil: "load" }); await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {}); },
    shot: async (n: string) => {
      await page.waitForTimeout(1_200);
      const data: Buffer = await page.screenshot({ type: "jpeg", quality: 55 });
      appendFileSync("/tmp/shots.txt", data.toString("base64").match(/.{1,4000}/g)!.map((d, i) => `SHOT ${after ? "改后" : "现在"}-${name}-${n} ${i} ${d}\n`).join(""));
    },
    openTools: async () => { if (phone && !(await tools.isVisible())) await page.locator("header").getByRole("button", { name: "工具", exact: true }).click(); },
    closeTools: async () => { if (phone && (await tools.isVisible())) await page.keyboard.press("Escape"); },
    advanced: async () => { await tools.getByRole("button", { name: "高级", exact: true }).click(); },
    paste: async (text: string) => { await page.evaluate((t: string) => navigator.clipboard.writeText(t), text); await page.keyboard.press("Control+V"); },
    /** What the preview shows, slide by slide. */
    slides: async (): Promise<string[]> => (await Promise.all(page.frames().slice(1).map((f: any) => f.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => (s as HTMLElement).innerText)).catch(() => [])))).flat(),
  };
}
type Device = Awaited<ReturnType<typeof device>>;
const step = async (name: string, who: string, phone: boolean, run: (d: Device) => Promise<void>) => {
  const d = await device(who, phone);
  try { await run(d); } catch (e) { broke++; console.log(`FAIL ${state}: ${name} broke off`, String((e as Error).stack ?? e).slice(0, 700)); await d.shot(`断在-${name}`).catch(() => {}); }
  await d.context.close();
};
const idOf = (d: Device) => new URL(d.page.url()).pathname.split("/")[2];

for (const phone of [false, true]) await step("从新建到发布", "ann", phone, async (d) => {
  await d.go("/home");
  await d.shot("0-首页-没有AI");
  const send = d.page.locator("form").first().getByRole("button", { name: "发送" });
  await d.page.locator("form textarea").first().fill("写一份培训方案");
  note(`${d.name}: the send button without an AI is disabled`, await send.isDisabled().catch(() => "not found"));
  if (after) await d.page.getByRole("button", { name: "新建工程自己写" }).click();
  else {
    const open = d.page.getByRole("button", { name: "新建工程", exact: true });
    const there = await open.first().isVisible().catch(() => false);
    note(`${d.name}: 新建工程 is on the screen of the home page`, there);
    if (there) await open.first().click(); else await d.page.evaluate(() => window.dispatchEvent(new Event("shell:new-project")));
  }
  await d.page.locator("dialog[open] input").first().fill("安全培训");
  await d.shot("0-新建的窗口");
  await d.page.getByRole("button", { name: "创建并进入工作台" }).click();
  await d.page.waitForURL(/\/slides\/[^/?]+/);
  const id = idOf(d);
  await db.update(decks).set({ theme: "light" }).where(eq(decks.id, id));
  await d.go(`/slides/${id}`);
  await d.shot("1-刚新建的空幻灯片");
  if (!after) {
    await d.openTools(); await d.advanced();
    await d.shot("2-打开高级");
    check(`${d.name}: with no slides 高级 has no box, only 还没有页面`, await d.box.count() === 0 && await d.tools.getByText("还没有页面").isVisible());
    // what the box that is there today makes of the same text
    await d.go(await seed(`raw-${phone}`, { markdown: "占位\n" }));
    await d.openTools(); await d.advanced();
    await d.box.click(); await d.page.keyboard.press("Control+A"); await d.paste(TEXTS.讲师);
    await until(async () => (await d.slides()).join("").includes("谢谢"));
    await d.shot("3-粘贴普通文字-框-要先有一页才有框");
    await d.closeTools();
    await d.shot("3-粘贴普通文字-画面-要先有一页才有框");
    const got = flat((await d.slides()).join(""));
    note(`${d.name}: today, pasted as it is, every character is shown`, got === want(TEXTS.讲师));
    return;
  }
  await d.page.getByRole("button", { name: "自己写", exact: true }).click();
  check(`${d.name}: 自己写 opens the box, and typing goes into it`, await d.box.isVisible() && await d.box.evaluate((e: Element) => document.activeElement === e));
  await d.shot("2-打开高级");
  await d.paste(TEXTS.讲师);
  check(`${d.name}: the preview shows every character`, await until(async () => flat((await d.slides()).join("")) === want(TEXTS.讲师)), await d.slides());
  await d.shot("3-粘贴普通文字-框");
  await d.closeTools();
  await d.page.waitForTimeout(1_500);
  await d.shot("3-粘贴普通文字-画面");
  note(`${d.name}: what is said over the preview`, await d.page.locator("main .note-warn").allInnerTexts());
  await d.openTools();
  await d.box.evaluate((e: HTMLTextAreaElement) => { e.focus(); e.setSelectionRange(e.value.length, e.value.length); });
  await d.tools.getByRole("button", { name: /分页/ }).click();
  await d.paste("第二页\n1. 带好安全帽\n2. 10*20 cm 的牌子");
  check(`${d.name}: 分页 and a second paste make a second slide with every character`, await until(async () => { const s = await d.slides(); return s.length === 2 && flat(s[1]) === "第二页1.带好安全帽2.10*20cm的牌子"; }), await d.slides());
  await d.shot("4-点分页后写第二页");
  check(`${d.name}: it is saved`, await until(async () => (await saved(id)).includes("---")), await saved(id));
  await d.closeTools();
  await d.page.locator("header").getByRole("button", { name: "发布", exact: true }).click();
  await d.page.locator("dialog[open]").getByRole("button", { name: "发布", exact: true }).click();
  const link = async () => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
  check(`${d.name}: it can be published`, await until(async () => !!await link()));
  await d.shot("5-发布后");
  const reader = await browser.newPage();
  await reader.goto(`${SITE}/p/${(await link()).slug}`, { waitUntil: "load" });
  const text = flat((await Promise.all(reader.frames().map((f: any) => f.evaluate(() => [...document.querySelectorAll(".slide")].map((s) => (s as HTMLElement).innerText).join("")).catch(() => "")))).join(""));
  check(`${d.name}: the public page shows every character of both`, text === want(TEXTS.讲师) + "第二页1.带好安全帽2.10*20cm的牌子", text);
  await reader.close();
  if (phone) return;
  const res = await d.page.request.get(`${SITE}/api/decks/${id}/pdf`, { timeout: 60_000 });
  note("pdf", res.status());
  if (!res.ok()) return;
  writeFileSync("/tmp/out.pdf", await res.body());
  const pdf = flat(execFileSync("pdftotext", ["-raw", "/tmp/out.pdf", "-"]).toString());
  note("pages of the PDF", execFileSync("pdfinfo", ["/tmp/out.pdf"]).toString().match(/Pages:\s+\d+/)?.[0]);
  const missing = [...new Set(TEXTS.讲师.split("\n").map(flat).filter((l) => l && !/^---/.test(l) && !pdf.includes(l)))];
  note("lines of the text not found in one piece in the PDF", missing);
});

if (after) {
  for (const [name, text] of Object.entries(TEXTS)) if (name !== "讲师") await step(`粘贴${name}`, "ann", false, async (d) => {
    const id = `t-${Object.keys(TEXTS).indexOf(name)}`, marked = name === "标记多" ? text.replace(/^# .*\n/, "") : text;
    await d.go(await seed(id)); await d.page.getByRole("button", { name: "自己写", exact: true }).click();
    await d.paste(marked);
    const shown = await until(async () => flat((await d.slides()).join("")) === want(marked), 6_000);
    check(`${name}: every character is shown`, shown, await d.slides());
    note(`${name}: slides`, (await d.slides()).length);
    await d.shot(`6-粘贴${name}`);
  });
  await step("撤销到空", "ann", false, async (d) => {
    await d.go(await seed("undo")); await d.page.getByRole("button", { name: "自己写", exact: true }).click();
    await d.paste("第一行\n第二行");
    await until(async () => (await saved("undo")).includes("第二行"));
    await d.page.keyboard.press("Control+Z");
    check("undo gives the empty box back, and that is saved", await d.box.inputValue() === "" && await until(async () => await saved("undo") === "") && await d.page.getByText("已保存").first().isVisible());
    await d.shot("7-撤销到空");
    await d.page.keyboard.press("Control+Shift+Z");
    check("redo brings it back", await until(async () => (await saved("undo")).includes("第二行")) && (await d.box.inputValue()).includes("第二行"));
  });
  await step("拼字", "ann", false, async (d) => {
    await d.go(await seed("ime")); await d.page.getByRole("button", { name: "自己写", exact: true }).click();
    const cdp = await d.context.newCDPSession(d.page);
    for (const text of ["n", "ni", "ni'h", "ni'hao"]) await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    check("the box shows what is being composed, and nothing of it is saved", await d.box.inputValue() === "ni'hao" && await saved("ime") === "", await d.box.inputValue());
    await cdp.send("Input.insertText", { text: "你好" });
    await d.page.keyboard.type("，大家");
    check("then the words are there once", await until(async () => await saved("ime") === "你好，大家\n") && await d.box.inputValue() === "你好，大家", [await saved("ime"), await d.box.inputValue()]);
  });
  await step("两个人", "ann", false, async (d) => {
    const path = await seed("two"), other = await device("ben", false);
    await d.go(path); await other.go(path);
    for (const [who, text] of [[d, "甲写的"], [other, "乙写的"]] as const) { await who.page.getByRole("button", { name: "自己写", exact: true }).click(); await who.page.keyboard.type(text); await who.page.waitForTimeout(2_500); }
    check("the second is asked, and has both ways to choose from", await other.page.getByRole("button", { name: "用我的" }).isVisible() && await other.box.inputValue() === "乙写的" && await saved("two") === "甲写的\n", [await saved("two"), await other.box.inputValue()]);
    await other.shot("8-两个人同时从空开始写");
    await other.context.close();
  });
}
// no slides, and somebody who may not write now
await step("只能查看", "cat", false, async (d) => {
  await d.go(await seed("view")); await d.advanced();
  note("a colleague with the company's default level: boxes, 自己写", [await d.box.count(), await d.page.getByRole("button", { name: "自己写", exact: true }).count()]);
  await d.shot("9-同事打开空幻灯片");
});
await step("AI 正在写", "ann", false, async (d) => {
  await d.go(await seed("held", { lockedBy: "ben", lockedUntil: new Date(Date.now() + 600_000) })); await d.advanced();
  check("while somebody's AI writes there is no box and no 自己写", await d.box.count() === 0 && await d.page.getByRole("button", { name: "自己写", exact: true }).count() === 0);
  await d.shot("9-AI正在写");
});
for (const phone of [false, true]) await step("AI 失败", "ann", phone, async (d) => {
  const id = `failed-${phone}`, path = await seed(id);
  await db.insert(deckMessages).values({ deckId: id, userId: "ann", role: "user", content: "写一份培训方案" });
  await d.go(path);
  await d.shot("9-AI失败后");
  if (after) check(`${d.name}: 自己写 stands beside 重试`, await d.page.locator("main").getByRole("button", { name: "自己写", exact: true }).isVisible() && await d.page.locator("main").getByRole("button", { name: "重试", exact: true }).isVisible());
});
await browser.close();
console.log(`checks (${state}): ran ${ran}, passed ${passed}, broke off ${broke}`);
process.exit(ran === passed && !broke ? 0 : 1);
