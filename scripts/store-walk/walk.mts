import { readFileSync } from "node:fs";
import { encode } from "next-auth/jwt";
import { chromium, type Locator, type Page } from "playwright-core";

const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", OLD = process.env.SIDE === "old", EACH = OLD ? 9 : 22;
const [l, view] = process.argv[2].split("-") as ["zh" | "en", "desktop" | "phone"];
const zh = l === "zh", phone = view === "phone", L = (a: string, b: string) => (zh ? a : b), c = `${l}-${view}`;
const NOT_READ = L("读取失败：Allpage 没能读完它，请再试一次；如果一直这样，请联系网站管理员", "Read failed: Allpage could not finish reading it. Please try again. If it keeps happening, contact the site's administrator");
const NOT_THERE = L("文件没有上传成功，请重试", "The file did not arrive. Please try again");
let ran = 0, passed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", `${c}: ${name}`, JSON.stringify(more)); };
const mode = (method: "GET" | "DELETE", how: string) => fetch("http://127.0.0.1:3490/_mode", { method: "POST", body: JSON.stringify({ [`${c} ${method}`]: how }) });
const token = await encode({ token: { sub: c, sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: phone, isMobile: phone, locale: zh ? "zh-CN" : "en-US", reducedMotion: "reduce", acceptDownloads: true });
await ctx.addCookies([[COOKIE, token], ["lang", l], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
ctx.setDefaultTimeout(30_000);
const errors: string[] = [], asked: string[] = [];
ctx.on("page", (p) => { p.on("pageerror", (e) => errors.push(e.message)); p.on("dialog", (d) => { asked.push(`${d.type()}: ${d.message()}`); void d.accept(); }); });
const statuses: string[] = [];
ctx.on("response", (r) => { if (/\/api\/(files|knowledge\?|slides\/[^/]+\/files)/.test(r.url()) && !(r.request().method() === "GET" && r.url().includes("knowledge"))) statuses.push(`${r.request().method()} ${new URL(r.url()).pathname.split("/")[2]} ${r.status()}`); });
async function shot(page: Page, name: string) {
  const jpg = await page.screenshot({ type: "jpeg", quality: 70, timeout: 10_000 }).catch((e) => { console.log(`no picture of ${name}: ${String(e).slice(0, 120)}`); return null; });
  jpg?.toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${OLD ? "old-" : ""}${name}-${c} ${i} ${d}`));
}
const secs = (from: number) => (Date.now() - from) / 1000;
// A new tab is known here only once the server answers: until then it is empty, and there is no picture of it.
/** Looks every second until `end` is there: how long it took, and what stood there instead of `busy` in the meantime. */
async function wait(from: number, busy: Locator, end: Locator, during?: () => Promise<unknown>) {
  const gaps: string[] = []; let pictured = !during;
  while (!(await end.isVisible())) {
    if (secs(from) > 130) throw new Error("nothing after 130 s");
    if (secs(from) > 3 && !(await busy.isVisible()) && !(await end.isVisible())) gaps.push(secs(from).toFixed(0));
    if (!pictured && secs(from) > 45) { pictured = true; await during!(); }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { took: secs(from), gaps };
}
const csv = (name: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(zh ? "型号,品名,单价\nKB-500,保温杯,1.20\n" : "Model,Name,Price\nKB-500,Vacuum bottle,1.20\n") });

const studio = await ctx.newPage(), base = await ctx.newPage(), list = await ctx.newPage();
await studio.goto(`${SITE}/slides/add-${c}`); await base.goto(`${SITE}/knowledge`); await list.goto(`${SITE}/knowledge`);
await studio.waitForTimeout(2000);
if (phone) await studio.getByRole("button", { name: L("工具", "Tools"), exact: true }).click();
const fits = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const add = (name: string) => studio.locator('form input[type="file"]').first().setInputFiles(csv(name));
const chip = (name: string) => studio.locator("span.inline-flex", { hasText: name });
const upload = async (name: string) => { await base.locator('input[type="file"][name="files"]').setInputFiles(csv(name)); await base.getByRole("button", { name: L("上传并抽取", "Upload and extract") }).click(); };
const note = base.locator("form .note-warn");
const open = async (name: string) => { const [tab] = await Promise.all([ctx.waitForEvent("page", { timeout: 130_000 }), list.getByRole("link", { name }).click()]); return tab; };

async function silent() {
  await mode("GET", "silent");
  await Promise.all([
    (async () => {
      const from = Date.now(); await add("silent.csv");
      const { took, gaps } = await wait(from, chip("silent.csv").getByText(L("上传中", "Uploading")), chip("silent.csv").locator("[role=status]"), () => shot(studio, "project-silent-waiting"));
      const said = await chip("silent.csv").locator("[role=status]").innerText(); await shot(studio, "project-silent-said");
      check("project, no answer: what it says", said === NOT_READ, said);
      check("project, no answer: after 90 s, not before", took >= 89 && took < 100, took);
      check("project, no answer: it says all the while that it is busy", gaps.length === 0, gaps);
      check("project: the message fits", await fits(studio));
    })(),
    (async () => {
      const from = Date.now(); await upload("silent.csv");
      const { took, gaps } = await wait(from, base.getByText(L("正在上传。请先不要关闭这个页面。", "Uploading. Keep this page open.")), note, () => shot(base, "knowledge-silent-waiting"));
      const said = await note.innerText(); await note.scrollIntoViewIfNeeded(); await shot(base, "knowledge-silent-said");
      check("knowledge base, no answer: what it says", said === `silent.csv · ${NOT_READ}`, said);
      check("knowledge base, no answer: after 90 s, not before", took >= 89 && took < 100, took);
      check("knowledge base, no answer: it says all the while that it is busy", gaps.length === 0, gaps);
      check("knowledge base: the message fits", await fits(base));
    })(),
    (async () => {
      const from = Date.now(), tab = await open("stored.csv");
      await tab.waitForURL(/\/api\/files\//, { timeout: 130_000 }); const took = secs(from), said = await tab.locator("body").innerText();
      await shot(tab, "open-silent-said"); await tab.close();
      check("opening, no answer: what it says", said.includes('"unavailable"'), said);
      check("opening, no answer: after 90 s, not before", took >= 89 && took < 100, took);
    })(),
  ]);
  check("no answer: the server's own answers, none broken off by the browser", statuses.filter((s) => s.endsWith("503")).length === 3 && statuses.length === 3, statuses);
}

async function missing() {
  await mode("GET", "missing"); statuses.length = 0;
  await add("missing.csv"); await chip("missing.csv").locator("[role=status]").waitFor();
  const inProject = await chip("missing.csv").locator("[role=status]").innerText(); await shot(studio, "project-missing-said");
  check("project, no such file: what it says", inProject === NOT_THERE, inProject);
  await upload("missing.csv"); await note.getByText("missing.csv").waitFor();
  const inBase = await note.innerText(); await note.scrollIntoViewIfNeeded(); await shot(base, "knowledge-missing-said");
  check("knowledge base, no such file: what it says", inBase === `missing.csv · ${NOT_THERE}`, inBase);
  const tab = await open("lost.csv"); await tab.waitForURL(/\/api\/files\//); const said = await tab.locator("body").innerText(); await shot(tab, "open-missing-said"); await tab.close();
  check("opening, no such file: what it says", said.includes('"gone"'), said);
}

async function normal() {
  await mode("GET", ""); statuses.length = 0;
  // the file that failed, once more
  const name = OLD ? "missing.csv" : "silent.csv";
  await add(name); const ready = chip(name).last();
  await studio.waitForFunction((n) => { const xs = [...document.querySelectorAll("span.inline-flex")].filter((x) => x.textContent?.includes(n)); return xs.length > 1 && xs.at(-1)!.textContent === n; }, name);
  await shot(studio, "project-again");
  check("project: the same file again is taken", (await ready.innerText()).trim() === name, await ready.innerText());
  await upload(name); const row = base.locator("li", { hasText: name });
  await row.getByText(L("1 张卡片", "1 cards")).waitFor(); await base.waitForTimeout(500); await shot(base, "knowledge-again");
  check("knowledge base: the same file again is taken and read", (await note.count()) === 0, (await row.innerText()).replace(/\s+/g, " "));
  // the file the store kept silent about. One that was gone (410) stays so in this browser, which does not ask again.
  // A file that is saved leaves no tab behind, and counts for the page that asked for it
  const [d] = await Promise.all([list.waitForEvent("download"), list.getByRole("link", { name: "stored.csv" }).click()]);
  const file = `${d.suggestedFilename()} ${readFileSync(await d.path(), "utf8")}`; check("opening: the file is saved, whole", file === "stored.csv Model,Price\nKB-500,1.20\n", file);
}

/** Deletes a project from its own page; resolves when the list is there. */
async function remove(id: string, name: string, during?: (page: Page, before: string) => Promise<void>) {
  const page = await ctx.newPage(); await page.goto(`${SITE}/slides/${id}-${c}`); await page.waitForTimeout(1500);
  const text = () => page.evaluate(() => document.body.innerText + [...document.querySelectorAll("[aria-busy=true],:disabled")].length);
  const before = await text();
  await page.getByRole("button", { name: L("更多", "More"), exact: true }).click();
  const from = Date.now(); await page.getByRole("menuitem", { name: L("删除", "Delete"), exact: true }).click();
  if (during) { await page.waitForTimeout(4000); await during(page, before); console.log(`${c}: while it is deleted the page ${(await text()) === before ? "looks as before" : "has changed"}`); }
  await page.waitForURL(/\/home/, { timeout: 90_000 }); const took = secs(from);
  await page.waitForTimeout(800); await shot(page, name);
  const body = await page.locator("body").innerText(); await page.close();
  return { took, body };
}

try {
  if (!OLD) await silent();
  await missing();
  await normal();
  if (!OLD) {
    await mode("DELETE", "silent");
    const { took, body } = await remove("gone", "delete-silent-done", (page) => shot(page, "delete-silent-waiting"));
    check("deleting a project with 5 files, no answer: gone after about 10 s", took >= 9.5 && took < 14, took);
    check("deleting: the list no longer has it, and has the others", !body.includes(L("要删的工程", "Project to delete")) && body.includes(L("加文件的工程", "Project for files")));
    await mode("DELETE", "");
  }
  const { took } = await remove("many", "delete-many-done");
  const seen = await (await fetch("http://127.0.0.1:3490/_seen")).json(), most = seen.peak[`${c} DELETE`];
  check("300 pictures are all deleted from the store", seen.deleted[c] === 300, { took, deleted: seen.deleted[c] });
  check(OLD ? "all at once before the change" : "ten at a time", OLD ? most > 50 : most <= 10, most);
} catch (e) { check("the walk went to its end", false, String(e).slice(0, 700)); for (const [i, p] of ctx.pages().entries()) await shot(p, `stopped-${i}`); }
check("no error on a page, and nothing asked but the deleting", errors.length === 0 && asked.every((a) => a.startsWith("confirm: ")), { errors, asked });
await browser.close();
console.log(`walk ${c}: expected ${EACH}, ran ${ran}, passed ${passed}`);
process.exit(ran === EACH && passed === EACH ? 0 : 1);
