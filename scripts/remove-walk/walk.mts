// Removing a file in a real browser, with a model that says what it was sent. Three people at once, on their own screens.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { desc, eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { blobs, deckMessages, deckSources, knowledgeFiles, members, orgs, users } from "../../apps/web/lib/db/schema";
import { DICT } from "../../apps/web/lib/i18n/dict/index";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { chromium } = web("playwright-core");
const { encode } = web("next-auth/jwt");
const SECRET = /紫色长颈鹿|8,?642\.75/;
const THEIRS = "型号,品名,售价(USD),备注\nYI-900,钛杯,8642.75,紫色长颈鹿\n", COSTS = "型号,内部成本价(USD),售价(USD)\nVB-500,2.83,4.35\n";
const VIEWS = [["desktop", "zh", 1366, 900], ["phone", "zh", 390, 844], ["phone", "en", 390, 844]] as const;
const CHECKS = 35;
let ran = 0, passed = 0;
const OUT = process.env.WALK_OUT!;
const say = (...words: unknown[]) => appendFileSync(`${OUT}/checks.txt`, `${words.join(" ")}\n`);

const sent: string[] = [];
const reply = (words: string) => `<reply-lang>zh-CN</reply-lang>\n<reply>${words}</reply>`;
function answerTo(prompt: string) {
  if (prompt.includes("Output the complete HTML document and nothing else")) return `<!DOCTYPE html><html lang="zh-CN"><head><title>报价</title></head><body><h1>钛杯报价</h1><p>交期 45 天</p></body></html>\n${reply("写好了")}`;
  const file = [...prompt.matchAll(/<file id=\\"([^\\]+)\\">([\s\S]*?)<\/file>/g)].find(([, , text]) => SECRET.test(text))?.[1];
  const data = file ? { values: [{ key: "price", label: "钛杯单价", value: 8642.75, source: { kind: "cell", fileId: file, sheet: "Sheet1", cell: "C2" } }], charts: [] } : { values: [], charts: [] };
  const slides = file ? ["# 钛杯报价\n\n给乙客户", "## 单价 {{v:price}}", "## 交期 45 天"] : ["# 钛杯报价", "## 交期 45 天"];
  return `<lang>zh-CN</lang>\n<data>${JSON.stringify(data)}</data>\n${slides.map((s) => `<slide>\n${s}\n</slide>`).join("\n")}\n${reply(file ? "单价取自报价单：8,642.75，备注紫色长颈鹿" : "写好了")}`;
}
createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; }).on("end", async () => {
    sent.push(body);
    if (body.includes("慢慢写")) await new Promise((r) => setTimeout(r, 12_000));
    const base = { id: "1", created: 0, model: "walk" };
    if (!JSON.parse(body).stream) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", refusal: null, content: JSON.stringify({ mode: "rewrite", edits: [], replyLang: "", reply: "" }) } }] }));
      return;
    }
    res.setHeader("content-type", "text/event-stream");
    res.end(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: answerTo(body) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
}).listen(4010, "127.0.0.1");

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });

async function walk([view, lang, width, height]: (typeof VIEWS)[number]) {
  const name = `${view}-${lang}`;
  const t = (zh: string, vars: Record<string, string> = {}) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), lang === "en" ? DICT[zh] : zh);
  const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; say(`${ok ? "ok  " : "FAIL"} ${name}: ${what}`, ok ? "" : String(more).slice(0, 700)); };
  const [user] = await db.insert(users).values({ email: `${name}@example.com`, lang }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
  const session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addCookies([{ name: "authjs.session-token", value: session, url: "http://localhost:3000" }, { name: "lang", value: lang, url: "http://localhost:3000" }]);
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  page.on("dialog", (d: { accept: () => Promise<void> }) => void d.accept());
  const button = (zh: string, vars?: Record<string, string>) => page.getByRole("button", { name: t(zh, vars), exact: true });
  const crossOf = (file: string) => button("移除「{file}」", { file });
  const text = () => page.locator("body").innerText() as Promise<string>;
  const settle = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 80; i++) { if (await ok()) return true; await page.waitForTimeout(400); } return false; };
  const shows = (zh: string, vars?: Record<string, string>) => settle(async () => (await text()).includes(t(zh, vars)));
  const drawer = async (zh: string) => { if (view !== "phone") return; await page.keyboard.press("Escape"); await page.waitForTimeout(200); await page.locator("header").getByRole("button", { name: t(zh), exact: true }).click(); };
  // next dev's own badge, which no site shows, lies over the lower left corner
  const noBadge = () => page.evaluate('document.querySelectorAll("nextjs-portal").forEach((x) => { x.style.display = "none"; })');
  const shot = async (what: string) => {
    await noBadge();
    const wide = await page.evaluate("document.documentElement.scrollWidth - innerWidth") as number;
    check(`${what}: nothing runs off the screen`, wide <= 0, wide);
    const png: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
    appendFileSync(`${OUT}/shots.txt`, png.toString("base64").match(/.{1,4000}/g)!.map((part, i) => `SHOT ${name}-${what} ${i} ${part}\n`).join(""));
  };
  const messages = (id: string) => db.select().from(deckMessages).where(eq(deckMessages.deckId, id));
  const files = async (id: string) => (await db.select().from(deckSources).where(eq(deckSources.deckId, id))).length;
  const stored = async () => (await db.select({ key: blobs.key }).from(blobs)).filter((b) => b.key.startsWith(`${org.id}/`)).length;
  const kept = async () => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.orgId, org.id)).orderBy(desc(knowledgeFiles.createdAt))).length;
  const csv = (file: string, body: string) => ({ name: file, mimeType: "text/csv", buffer: Buffer.from(body) });
  const promptFor = (words: string) => sent.filter((s) => s.includes(words)).join("\n");
  const fromHome = async (kind: string, words: string, file: { name: string }) => {
    await page.goto("http://localhost:3000/home", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => {});
    await button(kind).click();
    await page.getByLabel(t("要做什么"), { exact: true }).fill(words);
    await page.setInputFiles("input[type=file]", file);
    await button("发送").click();
    await page.waitForURL(/\/(slides|pages)\/[0-9a-f-]{36}/);
    return page.url().match(/[0-9a-f-]{36}/)![0] as string;
  };
  const turn = async (id: string, words: string) => {
    const before = (await messages(id)).length;
    await page.locator("aside form textarea").fill(words);
    await page.locator("aside form button[type=submit]").click();
    return settle(async () => (await messages(id)).length === before + 2);
  };
  const attach = async (file: { name: string }) => { await page.setInputFiles("aside input[type=file]", file); await button("移除").last().waitFor(); };

  // on /home nothing is uploaded before it is sent
  let uploads = 0;
  page.on("request", (r: { url: () => string }) => { if (r.url().includes("/api/uploads")) uploads++; });
  await page.goto("http://localhost:3000/home", { waitUntil: "load" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.setInputFiles("input[type=file]", csv("首页.csv", THEIRS));
  await button("移除").click();
  await page.waitForTimeout(500);
  check("home: a file crossed out before sending was never uploaded", uploads === 0 && await kept() === 0 && await stored() === 0 && !(await text()).includes("首页.csv"));

  const slides = await fromHome("幻灯片", `${name} 做一份报价`, csv("乙客户报价单.csv", THEIRS));
  check("slides are written from the file", await settle(async () => (await messages(slides)).length === 2) && SECRET.test(promptFor(`${name} 做一份报价`)));
  await drawer("页面");
  await crossOf("乙客户报价单.csv").click();
  check("the list: it says the AI will not read it again", await shows("已移除「{file}」，AI 不会再读到它。", { file: "乙客户报价单.csv" }), await text());
  check("and which slide and figure still hold it", await shows("第 {pages} 页用到了它的数字：{names}", { pages: "2", names: "钛杯单价" }) && await shows("已经写进页面的内容还在，请检查。"), await text());
  check("the server let go of it, and of the stored file", await files(slides) === 0 && await kept() === 0 && await stored() === 0);
  await noBadge();
  check("the whole note can be read without scrolling", await page.getByText(t("抄进正文的文字认不出是哪几页，请从头看一遍。")).evaluate((p: any) => { const r = p.getBoundingClientRect(), at = p.ownerDocument.elementFromPoint(r.right - 4, r.bottom - 3); return !!at && p.contains(at); }) === true);
  await shot("removed-from-list");
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => {});
  if (view === "phone") await drawer("页面").catch(() => {});
  check("after a reload it is not listed", await crossOf("乙客户报价单.csv").count() === 0);
  await drawer("工具");
  check("the next request holds nothing of it", await turn(slides, `${name} 写得更充实`) && promptFor(`${name} 写得更充实`).length > 100 && !SECRET.test(promptFor(`${name} 写得更充实`)));

  await page.waitForTimeout(800);
  await attach(csv("丙.csv", THEIRS));
  await settle(async () => await files(slides) === 1);
  await settle(async () => !(await text()).includes(t("上传中")));
  await button("移除").click();
  check("the composer: crossed out, it is gone from the project", await settle(async () => await files(slides) === 0) && await shows("已移除「{file}」，AI 不会再读到它。", { file: "丙.csv" }) && await kept() === 0);
  check("nothing was written from it, so it does not ask to check the page", !(await text()).includes(t("已经写进页面的内容还在，请检查。")));
  await shot("crossed-out");
  check("and it is not in the next request", await turn(slides, `${name} 改短一点`) && promptFor(`${name} 改短一点`).length > 100 && !SECRET.test(promptFor(`${name} 改短一点`)));

  await page.route("**/api/slides/*/files", async (r: { request: () => { method: () => string }; continue: () => Promise<void> }) => { if (r.request().method() === "POST") await new Promise((x) => setTimeout(x, 2500)); await r.continue(); });
  await page.waitForTimeout(800);
  await attach(csv("丁.csv", THEIRS));
  await page.locator("aside form textarea").fill("x");
  await button("移除").click();
  check("crossed out while uploading: it says it is being removed, and nothing can be sent", await shows("正在移除") && await page.locator("aside form button[type=submit]").isDisabled());
  check("and then it is gone", await settle(async () => !(await text()).includes(t("正在移除"))) && await files(slides) === 0 && await kept() === 0);
  await page.unroute("**/api/slides/*/files");

  await attach(csv("戊.csv", THEIRS));
  await settle(async () => await files(slides) === 1 && !(await text()).includes(t("上传中")));
  await page.route("**/api/slides/*/files", (r: { request: () => { method: () => string }; abort: () => Promise<void>; continue: () => Promise<void> }) => (r.request().method() === "DELETE" ? r.abort() : r.continue()));
  await button("移除").click();
  const failure = lang === "en" ? "the AI can still read it" : "AI 还会读到这个文件";
  check("when the server cannot be reached the file stays, and it says so", await settle(async () => (await text()).includes(failure)) && await button("移除").count() === 1 && await files(slides) === 1);
  await shot("not-removed");
  await page.unroute("**/api/slides/*/files");
  // the other window: the file goes, and this one still shows it
  const [{ fileId }] = await db.select().from(deckSources).where(eq(deckSources.deckId, slides));
  const other = await context.newPage();
  await other.goto("http://localhost:3000/home");
  const status = await other.evaluate(`fetch("/api/slides/${slides}/files", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ fileId: "${fileId}" }) }).then((r) => r.status)`);
  await other.close();
  const before = (await messages(slides)).length;
  await page.locator("aside form textarea").fill(`${name} 用上它`);
  await page.locator("aside form button[type=submit]").click();
  const gone = lang === "en" ? "nothing was sent to the AI" : "没有发给 AI";
  check("removed in another window: the message is not sent, it says why, and the words are back", status === 200 && await settle(async () => (await text()).includes(gone)) && await page.locator("aside form textarea").inputValue() === `${name} 用上它` && (await messages(slides)).length === before && promptFor(`${name} 用上它`) === "", await text());
  await shot("gone-elsewhere");
  await page.locator("aside form textarea").fill("");

  // while the AI writes
  await attach(csv("己.csv", THEIRS));
  await settle(async () => await files(slides) === 1 && !(await text()).includes(t("上传中")));
  await page.locator("aside form textarea").fill(`${name} 慢慢写`);
  await page.locator("aside form button[type=submit]").click();
  await settle(async () => (await messages(slides)).length === before + 1);
  await drawer("页面");
  check("while the AI writes it cannot be removed, and the reason is there", await shows("AI 写完后才能移除") && await crossOf("己.csv").isDisabled());
  check("what was said about the message before is gone", !(await text()).includes(gone));
  await shot("writing");
  check("afterwards it can", await settle(async () => (await messages(slides)).length === before + 2) && await settle(async () => await crossOf("己.csv").isEnabled()));

  // the notes about internal columns above the composer
  await drawer("工具");
  for (const file of ["甲一.csv", "甲二.csv", "甲三.csv"]) { await attach(csv(file, COSTS)); await settle(async () => (await text()).includes(file) && !(await text()).includes(t("上传中"))); }
  const include = button("带上");
  await settle(async () => await include.count() === 3);
  const inSight = (i: number) => include.nth(i).evaluate((b: any) => { const r = b.getBoundingClientRect(), at = b.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height - 3); return !!at && b.contains(at); }) as Promise<boolean>;
  const newestFirst = ((await page.locator("aside .note").allInnerTexts()) as string[])[0].includes("甲三.csv");
  check("the button of the file added last is in sight without scrolling", await inSight(0) === true && newestFirst);
  check("the same look finds a button that is scrolled away not in sight", await inSight(2) === false);
  await shot("internal-notes");
  await button("移除").last().click();
  check("removing one takes its note away too", await settle(async () => await include.count() === 2));

  const asked = await fromHome("幻灯片", `${name} 先问`, csv("成本.csv", COSTS));
  await button("不带，开始写").waitFor();
  await drawer("页面");
  await crossOf("成本.csv").click();
  await settle(async () => await files(asked) === 0);
  if (view === "phone") await page.keyboard.press("Escape");
  check("removed while it asks about its columns: there is nothing left to ask", await shows("带内部信息的文件已经移除，可以开始写了。") && await button("带上，开始写").count() === 0 && (await messages(asked)).length === 0);
  await shot("nothing-to-ask");
  await button("开始写").click();
  check("one click starts it, without the file", await settle(async () => (await messages(asked)).length === 2) && (await messages(asked)).every((m) => m.attachments.length === 0) && !promptFor(`${name} 先问`).includes("4.35"));

  const free = await fromHome("自由页面", `${name} 做一个页面`, csv("乙客户报价单.csv", THEIRS));
  check("a free page is written from the file", await settle(async () => (await messages(free)).length === 2) && SECRET.test(promptFor(`${name} 做一个页面`)));
  await page.waitForTimeout(800);
  await drawer("页面");
  await settle(async () => await crossOf("乙客户报价单.csv").isEnabled());
  await crossOf("乙客户报价单.csv").click();
  check("removing it there says to read the page through", await shows("认不出是哪几处，请把页面从头看一遍。") && await files(free) === 0);
  check("and the page still shows what was written", await page.frameLocator(`iframe[src*="${free}"]`).frameLocator("iframe").getByText("交期 45 天").waitFor().then(() => true, () => false));
  await shot("free-page");
  await drawer("工具");
  check("and the next request holds nothing of it", await turn(free, `${name} 换个颜色`) && promptFor(`${name} 换个颜色`).length > 100 && !SECRET.test(promptFor(`${name} 换个颜色`)));
  await context.close();
}

await Promise.all(VIEWS.map((v) => walk(v).catch((e) => say("FAIL", v.join("-"), String(e?.stack ?? e).slice(0, 900)))));
const expected = VIEWS.length * CHECKS;
say(`checks: expected ${expected}, ran ${ran}, passed ${passed}`);
await browser.close();
process.exit(passed === expected && ran === expected ? 0 : 1);
