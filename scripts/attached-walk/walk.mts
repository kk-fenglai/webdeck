// A price list with a cost column, attached on /home and in the studio. Three people at once, on their own screens.
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { desc, eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { deckMessages, decks, knowledgeFiles, members, orgs, users } from "../../apps/web/lib/db/schema";
import { DICT } from "../../apps/web/lib/i18n/dict/index";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { chromium } = web("playwright-core");
const { encode } = web("next-auth/jwt");
const COST = "内部成本价(USD,勿外传)", LONG = "Internal purchase price incl. packaging and inland freight (USD, do not share)";
const PRICES = `型号,品名,"${COST}",售价(USD),"${LONG}"\nVB-500,保温杯,2.83,4.35,2.91\n`, PLAIN = "型号,品名,售价(USD)\nVB-500,保温杯,4.35\n";
const VIEWS = [["desktop", "zh", 1366, 900], ["phone", "zh", 390, 844], ["phone", "en", 390, 844]] as const;
const SENTENCE = "给德国客户做一份保温杯报价，单价按附件，先讲交期";
let ran = 0, passed = 0;
// To files, printed by a step of their own: long lines from three walks at once got lost in the log.
const OUT = process.env.WALK_OUT!;
const say = (...words: unknown[]) => appendFileSync(`${OUT}/checks.txt`, `${words.join(" ")}\n`);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });

async function walk([view, lang, width, height]: (typeof VIEWS)[number]) {
  const name = `${view}-${lang}`, t = (zh: string) => (lang === "en" ? DICT[zh] : zh);
  const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; say(`${ok ? "ok  " : "FAIL"} ${name}: ${what}`, ok ? "" : more); };
  const [user] = await db.insert(users).values({ email: `${name}@example.com`, lang }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
  const session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addCookies([{ name: "authjs.session-token", value: session, url: "http://localhost:3000" }, { name: "lang", value: lang, url: "http://localhost:3000" }]);
  let page = await context.newPage();
  page.setDefaultTimeout(45_000);
  const button = (zh: string) => page.getByRole("button", { name: t(zh), exact: true });
  const text = () => page.locator("body").innerText() as Promise<string>;
  const settle = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 60; i++) { if (await ok()) return true; await page.waitForTimeout(500); } return false; };
  const shot = async (what: string) => {
    const wide = await page.evaluate("document.documentElement.scrollWidth - innerWidth") as number;
    check(`${what}: nothing runs off the screen`, wide <= 0, wide);
    const png: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
    appendFileSync(`${OUT}/shots.txt`, png.toString("base64").match(/.{1,4000}/g)!.map((part, i) => `SHOT ${name}-${what} ${i} ${part}\n`).join(""));
  };
  const fromHome = async (kind: string, prices: string) => {
    await page.goto("http://localhost:3000/home", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => {});
    await button(kind).click();
    await page.getByLabel(t("要做什么"), { exact: true }).fill(SENTENCE);
    await page.setInputFiles("input[type=file]", { name: "报价单.csv", mimeType: "text/csv", buffer: Buffer.from(prices) });
    await button("发送").click();
    await page.waitForURL(/\/(slides|pages)\/[0-9a-f-]{36}/);
    return page.url().match(/[0-9a-f-]{36}/)![0] as string;
  };
  const messages = (id: string) => db.select().from(deckMessages).where(eq(deckMessages.deckId, id));
  const newest = async () => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.orgId, org.id)).orderBy(desc(knowledgeFiles.createdAt)).limit(1))[0];
  const asks = async () => {
    await button("不带，开始写").waitFor();
    const seen = await text(), box = await button("带上，开始写").boundingBox();
    return seen.includes(SENTENCE) && seen.includes("报价单.csv") && seen.includes(COST) && seen.includes(LONG) && !/2\.83|2\.91/.test(seen) && !!box && box.y + box.height <= height && box.x + box.width <= width;
  };
  const tools = async () => { if (view === "phone") await button("工具").click(); };

  const slides = await fromHome("幻灯片", PRICES);
  check("the studio asks on the first screen, with the request, the file and both columns", await asks(), await text());
  await page.waitForTimeout(1500);
  check("nothing was sent yet", (await messages(slides)).length === 0);
  await shot("asks");
  await page.reload();
  check("it still asks after a reload", await asks());
  const url = page.url();
  await page.close();
  page = await context.newPage();
  page.setDefaultTimeout(45_000);
  await page.goto(url);
  check("it still asks after the tab was closed", await asks() && (await messages(slides)).length === 0);
  await button("不带，开始写").click();
  check("one click starts the AI, with the same words and file", await settle(async () => (await messages(slides)).length === 2) && (await messages(slides)).some((m) => m.content === SENTENCE && m.attachments.length === 1));
  check("the columns stay out", (await newest()).error === null);
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => {});
  check("it does not ask or send again", await button("不带，开始写").count() === 0 && (await messages(slides)).length === 2);

  await tools();
  await button("带上").waitFor();
  check("beside the composer: the columns and the other choice", (await text()).includes(LONG) && !/2\.83|2\.91/.test(await text()));
  await shot("left-out");
  await button("带上").click();
  await button("以后不带").waitFor();
  check("included, for this project", (await newest()).error?.code === "source.internalFor");
  await page.reload();
  await page.waitForLoadState("networkidle").catch(() => {});
  await tools();
  await button("以后不带").waitFor();
  check("still included after a reload", true);
  await shot("included");
  await page.setInputFiles("aside input[type=file]", { name: "第二份.csv", mimeType: "text/csv", buffer: Buffer.from(PRICES) });
  await button("带上").waitFor();
  check("a file added here is named before it is sent, and starts left out", (await text()).includes("第二份.csv") && await button("以后不带").count() === 1 && (await messages(slides)).length === 2);
  const inSight = await button("带上").evaluate("(b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height - 3)); }");
  check("its button is in sight without scrolling", inSight === true);
  await shot("second-file");

  const free = await fromHome("自由页面", PRICES);
  check("a free page asks too", await asks());
  await button("带上，开始写").click();
  check("including starts it with one click", await settle(async () => (await messages(free)).length === 2));
  check("and is remembered", (await newest()).error?.code === "source.internalFor");

  const plain = await fromHome("幻灯片", PLAIN);
  check("a price list without such columns starts by itself", await settle(async () => (await messages(plain)).length === 2) && await button("不带，开始写").count() === 0);
  check("three projects were made", (await db.select().from(decks).where(eq(decks.orgId, org.id))).length === 3);
  await context.close();
}

await Promise.all(VIEWS.map((v) => walk(v).catch((e) => say("FAIL", v.join("-"), String(e?.stack ?? e).slice(0, 900)))));
const expected = VIEWS.length * 21;
say(`checks: expected ${expected}, ran ${ran}, passed ${passed}`);
await browser.close();
process.exit(passed === expected ? 0 : 1);
