// A price list with a cost column through the knowledge base: uploaded, approved, added back, confirmed. Three people at once.
import { createRequire } from "node:module";
import { db } from "../../apps/web/lib/db/index";
import { members, orgs, productCards, users } from "../../apps/web/lib/db/schema";

const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const { chromium } = web("playwright-core");
const { encode } = web("next-auth/jwt");
const COST = "内部成本价(USD,勿外传)", LONG = "Internal purchase price incl. packaging and inland freight (USD, do not share)";
const PRICES = `型号,品名,"${COST}",售价(USD),"${LONG}",内部尺寸(mm)\nVB-500,保温杯,2.83,4.35,2.91,66\nVB-600,保温杯,2.99,4.99,3.07,70\n`;
const WORDS = {
  zh: { upload: "上传并抽取", all: "全部标为已审核", back: "加回来", held: /^通过含内部信息的/, done: "已审核", pending: "待审核 · 点击通过" },
  en: { upload: "Upload and extract", all: "Approve all", back: "Add back", held: /^Approve \d+ with internal/, done: "Approved", pending: "Pending · click to approve" },
};
const VIEWS = [["desktop", "zh", 1366, 900], ["phone", "zh", 390, 844], ["phone", "en", 390, 844]] as const;

let ran = 0, passed = 0;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });

async function walk([view, lang, width, height]: (typeof VIEWS)[number]) {
  const name = `${view}-${lang}`, w = WORDS[lang];
  const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${what}`, ok ? "" : more); };
  const [user] = await db.insert(users).values({ email: `${name}@example.com`, lang }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
  await db.insert(productCards).values([
    { orgId: org.id, model: "OLD-1", name: "旧卡片", specs: { [COST]: { value: "2.83" } } },
    { orgId: org.id, model: "OLD-2", name: "旧卡片", specs: { 内部尺寸: { value: "66" } } },
  ]);
  const session = await encode({ token: { sub: user.id }, secret: process.env.AUTH_SECRET!, salt: "authjs.session-token" });
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addCookies([{ name: "authjs.session-token", value: session, url: "http://localhost:3000" }, { name: "lang", value: lang, url: "http://localhost:3000" }]);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const dialogs: string[] = [];
  let accept = true;
  page.on("dialog", (d: { message(): string; accept(): Promise<void>; dismiss(): Promise<void> }) => { dialogs.push(d.message()); void (accept ? d.accept() : d.dismiss()); });
  const open = (tab: string) => page.goto(`http://localhost:3000/knowledge?tab=${tab}`, { waitUntil: "load" });
  const text = () => page.locator("body").innerText() as Promise<string>;
  const until = async (tab: string, ready: (s: string) => boolean) => { for (let i = 0; i < 20; i++) { await open(tab); if (ready(await text())) return; await page.waitForTimeout(500); } };
  const button = (label: string | RegExp) => page.getByRole("button", { name: label, exact: typeof label === "string" });
  const shot = async (what: string) => {
    const wide = await page.evaluate("[document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('li *')].filter((e) => e.getClientRects().length && !e.closest('details:not([open]) form.space-y-4') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className)]") as (number | string)[];
    check(`${what}: nothing runs off the screen`, wide.length === 1 && Number(wide[0]) <= 0, wide);
    await page.setViewportSize({ width, height: view === "phone" ? 1500 : height });
    const png: Buffer = await page.screenshot({ type: "jpeg", quality: 40 });
    await page.setViewportSize({ width, height });
    console.log(`SHOT ${name}-${what} ${png.toString("base64")}`);
  };

  await open("files");
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.setInputFiles("input[name=files]", { name: "报价单.csv", mimeType: "text/csv", buffer: Buffer.from(PRICES) });
  await button(w.upload).click();
  await page.waitForURL(/queued=1/);
  await until("files", (s) => s.includes(COST));
  let s = await text();
  check("the file names both columns and no value", s.includes(COST) && s.includes(LONG) && !/2\.83|2\.91/.test(s), s);
  check("both columns can be added back", await button(w.back).count() === 2);
  await shot("left-out");

  await open("cards");
  await button(w.all).click();
  await until("cards", (x) => x.split(w.pending).length === 2);
  check("approve all leaves only the old card with the cost", await button(w.pending).count() === 1 && await button(w.all).count() === 0 && await button(w.held).count() === 1);
  await shot("old-card");

  await open("files");
  await button(w.back).first().click();
  await page.waitForURL(/queued=1/);
  check("adding back asks first, with the column's name", dialogs.length === 1 && dialogs[0].includes(COST), dialogs);
  await until("files", (x) => x.includes(LONG) && !x.includes(COST));
  check("the other column stays out", await button(w.back).count() === 1);
  await shot("added-back");
  await open("cards");
  check("the file's cards wait for approval again", await button(w.pending).count() === 3, await button(w.pending).count());
  await page.locator("summary", { hasText: "VB-500" }).click({ position: { x: 5, y: 5 } });
  await shot("card-open");

  accept = false;
  await button(w.held).click();
  await page.waitForTimeout(300);
  await open("cards");
  check("without the confirmation nothing is approved", await button(w.pending).count() === 3 && dialogs.at(-1)!.includes(COST), dialogs);
  accept = true;
  await button(w.pending).first().click();
  await until("cards", (x) => x.split(w.pending).length === 3);
  check("one card asks on its own", dialogs.length === 3 && dialogs[2].includes(COST) && await button(w.pending).count() === 2, dialogs);
  await button(w.held).click();
  await until("cards", (x) => !x.includes(w.pending));
  check("confirmed, all are approved", await button(w.pending).count() === 0 && await button(w.held).count() === 0);
  await context.close();
}

const results = await Promise.allSettled(VIEWS.map(walk));
for (const r of results) if (r.status === "rejected") console.log("FAIL", String(r.reason).slice(0, 600));
const expected = VIEWS.length * 13;
console.log(`checks: expected ${expected}, ran ${ran}, passed ${passed}`);
await browser.close();
await new Promise<void>((done) => { process.stdout.write("\n", () => done()); });
process.exit(passed === expected ? 0 : 1);
