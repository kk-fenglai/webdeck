// Temporary: the public link of a free page and its paper, as a computer, an iPhone and an Android phone, in a production build.   public.mts chromium | firefox | webkit
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, orgs } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";
import { sheetsOf, told } from "../verify-fit-free.ts";
import { browser, check, company, engine, finish, note, SITE, step, wait } from "./common.mts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const ts = createRequire(import.meta.url)("typescript") as typeof import("typescript");
const LINES = 90;
const c = await company("public", "en");
const p = await c.project("long", "Long report", `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Long report</title></head><body style="font:18px/1.6 sans-serif"><h1>Long report</h1>${Array.from({ length: LINES }, (_, i) => `<p>line${i}; goods leave in time</p>`).join("")}</body></html>`);
const [deck] = await db.select().from(decks).where(eq(decks.id, p.id)), [org] = await db.select().from(orgs).where(eq(orgs.id, deck.orgId));
const link = `${SITE}/p/${(await publishDeck(deck, org, deck.ownerId!)).slug}`;

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const phone = (userAgent: string) => ({ userAgent, viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, ...(engine === "firefox" ? {} : { isMobile: true }) });
const WHO = { computer: { viewport: { width: 1366, height: 768 }, screen: { width: 1366, height: 768 } }, iPhone: phone(IPHONE), Android: phone(ANDROID) };

/** The function as it stands in a script: from its name to the brace that ends it. */
function cutOut(source: string): string {
  const from = source.search(/var onPhone=|function onPhone\(/);
  if (from < 0) return "";
  let depth = 0;
  for (let i = source.indexOf("{", from); i < source.length; i++) { if (source[i] === "{") depth++; if (source[i] === "}" && !--depth) return source.slice(from, i + 1); }
  return "";
}
/** Names it uses that it does not declare itself. */
function outside(text: string): string[] {
  const file = ts.createSourceFile("x.js", text, ts.ScriptTarget.Latest, true), used = new Set<string>(), own = new Set<string>();
  const go = (n: import("typescript").Node) => {
    if (ts.isIdentifier(n)) {
      const up = n.parent as any;
      if ((ts.isVariableDeclaration(up) || ts.isParameter(up) || ts.isFunctionDeclaration(up) || ts.isFunctionExpression(up)) && up.name === n) own.add(n.text);
      else if (!(ts.isPropertyAccessExpression(up) && up.name === n) && !(ts.isPropertyAssignment(up) && up.name === n)) used.add(n.text);
    }
    ts.forEachChild(n, go);
  };
  go(file);
  return [...used].filter((n) => !own.has(n)).sort();
}

for (const [who, device] of Object.entries(WHO)) await step(who, async () => {
  const context = await browser.newContext({ locale: "en-GB", timezoneId: "Asia/Shanghai", ...device }), page = await context.newPage(), errors: string[] = [], isPhone = who !== "computer";
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (e: any) => errors.push(`${e?.name}: ${e?.message} ${String(e?.stack).slice(0, 300)}`));
  page.on("console", (m: any) => { if (m.type() === "error") note(`${who}: console: ${m.text().slice(0, 200)}`); });
  await page.goto(link, { waitUntil: "load" });
  const heard = isPhone ? (await wait(3000), false) : await told(page);
  await wait(500);
  const inner = page.frames().find((f: any) => f.url().includes("/api/pages/doc/"))!;
  const state = await page.evaluate(() => ({ media: (document.getElementById("wd-phone-paper") as HTMLStyleElement).media, address: document.getElementById("wd-address")!.textContent }));
  check(`${who}: the mark for a phone's paper is ${isPhone ? "there" : "not there"}`, state.media === (isPhone ? "print" : "not all") && state.address === link, state);
  const copies = await inner.evaluate(() => document.querySelectorAll("iframe[data-wd-paper]").length);
  check(`${who}: the page ${isPhone ? "makes no copy for paper" : "makes its copy for paper, and the page around is told"}`, isPhone ? !copies && !(await told(page, 200)) : copies > 0 && heard, { copies, heard });

  const scripts = async (f: any) => (await f.evaluate(() => [...document.scripts].map((s) => s.textContent).join("\n"))) as string;
  for (const [where, f] of [["the page around", page.mainFrame()], ["the page itself (paper.ts)", inner]] as const) {
    const text = cutOut(await scripts(f)), names = outside(text);
    if (who === "computer") note(`SOURCE ${where}: ${text}`);
    check(`${who}: ${where}: onPhone uses only what every browser has`, !!text && names.every((n) => ["navigator", "Math", "screen", "matchMedia"].includes(n)), { names, text });
    let alone: unknown;
    try { alone = runInNewContext(`${text};onPhone()`, { navigator: { userAgent: (device as any).userAgent ?? "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }, screen: device.screen, matchMedia: () => ({ matches: false }) }); } catch (e) { alone = String(e); }
    check(`${who}: ${where}: cut out and run alone it says ${isPhone}`, alone === isPhone, alone);
    for (const [ua, screen, coarse, want] of [["Macintosh", 390, true, true], ["Macintosh", 390, false, false], ["Macintosh", 820, true, false], ["Android", 820, true, false]] as const)
      if (who === "computer") check(`${where}: alone, ${ua}, screen ${screen}, finger ${coarse}: ${want}`, (() => { try { return runInNewContext(`${text};onPhone()`, { navigator: { userAgent: ua }, screen: { width: screen, height: 1180 }, matchMedia: () => ({ matches: coarse }) }) === want; } catch { return false; } })());
  }

  await page.emulateMedia({ media: "print" });
  await wait(400);
  const paper = await page.evaluate(() => ({ stands: [...document.body.children].filter((e) => e.getClientRects().length).map((e) => e.id || e.localName), says: document.getElementById("wd-phone")!.innerText.replace(/\s+/g, " "), high: Math.round(document.getElementById("wd-frame")!.getBoundingClientRect().height) }));
  check(`${who}: on paper ${isPhone ? "only the sentence with the address" : "the page, on several sheets"}`, isPhone ? paper.stands.join() === "wd-phone" && paper.says.startsWith("To print this page, open this address on a computer.") && paper.says.includes(link) : paper.stands.includes("wd-frame") && !paper.stands.includes("wd-phone") && paper.high > 2000, paper);
  let sheets = "";
  if (engine === "chromium") {
    await page.emulateMedia({ media: null });
    const pdf: Buffer = await page.pdf({ preferCSSPageSize: true, format: "A4", printBackground: true });
    const { texts } = await sheetsOf(pdf, isPhone ? { margin: -1 } : {}), all = texts.join("");
    const found = Array.from({ length: LINES }, (_, i) => all.split(`line${i};`).length - 1);
    sheets = `, pdf: ${texts.length} sheets, ${found.filter((n) => n === 1).length} of ${LINES} lines once`;
    check(`${who}: the printed file has ${isPhone ? "the sentence and no line of the page" : "every line of the page once"}`, isPhone ? texts.length === 1 && /Toprintthispage/.test(all.replace(/\s/g, "")) && found.every((n) => !n) : texts.length > 1 && found.every((n) => n === 1), { sheets: texts.length, all: all.slice(0, 300) });
  }
  check(`${who}: no error in the page`, !errors.length, errors);
  console.log(`SAME ${engine} ${who}: mark "${state.media}", ${copies} copies, told ${heard}, on paper ${paper.stands.join("+")} ${isPhone ? "" : `${paper.high} px`}${sheets}`);
  await context.close();
});
await finish();
