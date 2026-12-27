import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { encode } from "next-auth/jwt";
import { chromium } from "playwright-core";
import { TEXT, words } from "./text.mts";

const SITE = "http://localhost:3000", COOKIE = "authjs.session-token", EACH = 17;
const { getDocumentProxy } = await import(createRequire(`${process.cwd()}/apps/web/package.json`).resolve("unpdf").replace(/index\.cjs$/, "index.mjs"));
const [l, view] = process.argv[2].split("-") as ["zh" | "en", "desktop" | "phone"];
const zh = l === "zh", phone = view === "phone", L = (a: string, b: string) => (zh ? a : b), c = `${l}-${view}`;
const SLOW = L("AI 用的时间太长，已经停下，这次没有完成。请再试一次；如果一直这样，请减少内容后再试", "The AI took too long and was stopped, so this was not finished. Please try again, and if it keeps happening, try with less content.");
let ran = 0, passed = 0;
const check = (name: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(ok ? "ok" : "FAIL", `${c}: ${name}`, typeof more === "string" && ok ? more : ok ? "" : JSON.stringify(more)); };
const send = (name: string, jpg: Buffer) => jpg.toString("base64").match(/.{1,4000}/g)!.forEach((d, i) => console.log(`SHOT ${name}-${c} ${i} ${d}`));
const token = await encode({ token: { sub: c, sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 }, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone, locale: zh ? "zh-CN" : "en-US", reducedMotion: "reduce" });
await ctx.addCookies([[COOKIE, token], ["lang", l], ["tz", "Europe/Berlin"]].map(([name, value]) => ({ name, value, url: SITE })));
// the services that do not answer are for the server; this browser does without them
await ctx.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (r) => r.abort());
const page = await ctx.newPage(); page.setDefaultTimeout(30_000); page.on("dialog", (d) => void d.accept());
const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
const shot = async (name: string) => { await page.evaluate(() => document.fonts.ready.then(() => {})); send(name, await page.screenshot({ type: "jpeg", quality: 80 })); };
const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("dialog[open]")].every((d) => d.scrollWidth <= d.clientWidth));
const deck = `deck-${c}`, preview = async (lang: string) => (await page.request.get(`${SITE}/api/decks/${deck}/preview?lang=${lang}`)).text();

try {
  // 1. the PDF
  await page.goto(`${SITE}/slides/${deck}`, { waitUntil: "load" }); await page.waitForTimeout(1500);
  await page.getByRole("button", { name: L("更多", "More"), exact: true }).click();
  let t = Date.now();
  const saved = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("menuitem", { name: /PDF/ }).click();
  await page.waitForTimeout(1500); await shot("pdf-busy");
  const pdf = await (await saved).path(), took = (Date.now() - t) / 1000;
  check("the PDF comes in time though the font service is silent", took > 8 && took < 40, `${took.toFixed(1)} s`);
  const doc = await getDocumentProxy(new Uint8Array(readFileSync(pdf))); let text = "", boxes = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n); text += (await p.getTextContent()).items.map((i: { str?: string }) => i.str ?? "").join("");
    for (const args of (await p.getOperatorList()).argsArray) for (const run of args ?? []) if (Array.isArray(run)) boxes += run.filter((g) => g?.originalCharCode === 0).length;
  }
  const plain = text.replace(/\s+/g, "").normalize("NFKC").toLowerCase(), lost = words(TEXT[l]).filter((w) => !plain.includes(w.toLowerCase())); // the theme sets table heads in capitals
  check("every line of the text is in the PDF", lost.length === 0 && words(TEXT[l]).length > 12, { lost, plain });
  check("no letter is an empty box", boxes === 0, boxes);
  check("one page per slide", doc.numPages === 4, doc.numPages);
  if (!phone) {
    execFileSync("pdftoppm", ["-jpeg", "-r", "60", pdf, `/tmp/pdf-${c}`]);
    for (const f of readdirSync("/tmp").filter((f) => f.startsWith(`pdf-${c}-`)).sort()) send(`pdf-page${f.match(/-(\d+)\.jpg/)![1]}`, readFileSync(`/tmp/${f}`));
  }

  // 2. translating
  await page.goto(`${SITE}/slides/${deck}?tab=languages`, { waitUntil: "load" });
  const box = page.locator("dialog[open]"), warn = box.locator(".note-warn"), row = (name: string) => box.locator("li", { hasText: name });
  await box.waitFor(); await page.waitForTimeout(1000);
  t = Date.now();
  await box.getByRole("button", { name: L("一键同步 3 个过期版本", "Re-translate 3 outdated versions") }).click();
  await warn.waitFor({ timeout: 40_000 }); await page.waitForTimeout(400);
  const said = await warn.innerText(); await shot("translate-all");
  check("it says that not all was translated, and why", said.includes(L("没有全部翻译完：", "Not everything was translated: ") + SLOW), said);
  check("it names the languages that still have the earlier translation", said.includes(L("Français 还是原来的译文。", "Still the earlier translation: Français.")) || /Español.*Français|Français.*Español/.test(said), said);
  check("the finished one is saved", (await preview("de")).includes("(de)"));
  check("the earlier French text is still there", (await preview("fr")).includes("earlier fr text"));
  check("the message fits the window", await fits());
  await row("Français").getByRole("button", { name: L("重新翻译", "Re-translate") }).click();
  await box.getByText(L("翻译失败：", "Translation failed: ") + SLOW).waitFor({ timeout: 40_000 }); await page.waitForTimeout(400); await shot("translate-one");
  check("one language: it says why, and the earlier text is still there", (await preview("fr")).includes("earlier fr text"));
  await row("Español").getByRole("button", { name: L("重新翻译", "Re-translate") }).click();
  await box.getByText(L("已生成 Español 版本。", "Español version generated.")).waitFor();
  check("a language the AI answers for is translated as before", (await preview("es")).includes("(es)"));

  // 3. product cards
  await page.goto(`${SITE}/knowledge`, { waitUntil: "load" }); await page.waitForTimeout(800);
  const file = (name: string) => page.locator("li", { hasText: name }), again = L("重新抽取", "Re-extract"), old = `${c} ${L("产品目录.txt", "catalogue.txt")}`, fresh = `${c}-new.txt`;
  await file(old).getByRole("button", { name: again }).click();
  await file(old).getByText(L("抽取中…", "Extracting…")).waitFor();
  await page.locator("input[type=file][name=files]").setInputFiles({ name: fresh, mimeType: "text/plain", buffer: Buffer.from("KB-500 vacuum bottle, 500 ml\n") });
  await page.getByRole("button", { name: L("上传并抽取", "Upload and extract") }).click();
  await file(fresh).waitFor(); await shot("cards-busy");
  for (const name of [old, fresh]) await file(name).getByText(SLOW).waitFor({ timeout: 45_000 });
  await page.waitForTimeout(400); await page.locator("li", { hasText: fresh }).scrollIntoViewIfNeeded(); await shot("cards-slow");
  const rows = [await file(old).innerText(), await file(fresh).innerText()];
  check("both files say failed and why, by themselves", rows.every((r) => r.toLowerCase().includes(L("失败", "failed")) && !r.includes(L("抽取中…", "Extracting…"))), rows);
  check("both can be extracted again", (await file(old).getByRole("button", { name: again }).isEnabled()) && (await file(fresh).getByRole("button", { name: again }).isEnabled()));
  check("the page fits the window", await fits());
  await page.goto(`${SITE}/knowledge?tab=cards`, { waitUntil: "load" }); await page.waitForTimeout(400); await shot("cards-kept");
  check("the earlier card is still there", (await page.getByText("EARLIER-1").count()) > 0);
  await page.goto(`${SITE}/knowledge`, { waitUntil: "load" });
  await file(fresh).getByRole("button", { name: again }).click();
  await file(fresh).getByText(L("1 张卡片", "1 cards")).waitFor(); await shot("cards-again");
  check("extracting again works once the AI answers", !(await file(fresh).innerText()).includes(SLOW));
} catch (e) { check("the walk went to its end", false, String(e).slice(0, 700)); await shot("stopped"); }
check("no error on the page", errors.length === 0, errors);
await browser.close();
console.log(`walk ${c}: expected ${EACH}, ran ${ran}, passed ${passed}`);
process.exit(ran === EACH && passed === EACH ? 0 : 1);
