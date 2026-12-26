// Temporary: the site as it is built: a long deck exported from the studio's menu, and its public page printed. Both PDFs are read back.  site.mts <folder>
import { readFileSync, writeFileSync } from "node:fs";
import { encode } from "next-auth/jwt";
import { chromium } from "playwright-core";
import { getDocumentProxy } from "unpdf";
import { db } from "../../apps/web/lib/db";
import { publications } from "../../apps/web/lib/db/schema";
import { PAPER } from "../verify-fit-paper.ts";
import { check, done } from "./lib.mts";
const out = process.argv[2], SITE = "http://localhost:3000", COOKIE = "authjs.session-token", FOOT = 674;
const marks = (m: string) => [...PAPER.matchAll(new RegExp(`${m}(\\d+);`, "g"))].map((x) => x[1]).join();
async function read(name: string, pdf: Buffer) {
  writeFileSync(`${out}/${name}.pdf`, pdf);
  const doc = await getDocumentProxy(new Uint8Array(pdf)), at: { m: string; is: string; n: number; top: number; bottom: number }[] = [], pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), k = 720 / p.getViewport({ scale: 1 }).height; let text = ""; const y: { top: number; bottom: number }[] = [];
    for (const i of (await p.getTextContent()).items) if ("str" in i) for (const c of i.str.replace(/\s/g, "")) { text += c; y.push({ top: 720 - (i.transform[5] + i.transform[3]) * k, bottom: 720 - i.transform[5] * k }); }
    pages.push(text); for (const x of text.matchAll(/([wz])(\d+);/gi)) at.push({ m: x[1].toLowerCase(), is: x[2], n, ...y[x.index] });
  }
  for (const m of ["w", "z"]) { const got = at.filter((x) => x.m === m).map((x) => x.is), want = marks(m).split(","), off = want.findIndex((x, i) => x !== got[i]); check(`${name}: every line ${m} once, in its order (${want.length})`, got.join() === want.join(), [got.length, want.length, off, got.slice(off - 2, off + 3), want.slice(off - 2, off + 3)]); }
  const low = at.filter((x) => x.top < 0 || x.bottom > FOOT + 1); check(`${name}: every line whole above the footer`, !low.length, low.slice(0, 4));
  console.log(`${name}: ${pages.length} pages, ${at.length} lines`);
  return pages;
}
const token = await encode({ token: { sub: "a", sessionVersion: 0 }, secret: process.env.AUTH_SECRET!, salt: COOKIE });
const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }), ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US", acceptDownloads: true });
await ctx.addCookies([[COOKIE, token], ["lang", "en"]].map(([name, value]) => ({ name, value, url: SITE })));
const p = await ctx.newPage(); p.setDefaultTimeout(60_000);
await p.goto(`${SITE}/slides/long`, { waitUntil: "load" }); await p.waitForTimeout(2000);
const answered = p.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/pdf"));
await p.getByRole("button", { name: "More", exact: true }).click(); const saved = p.waitForEvent("download"); await p.getByRole("menuitem", { name: /PDF/ }).click();
const res = await answered, header = res.headers()["x-continued-slides"] ?? "", ms = res.headers()["x-render-ms"];
console.log(`export: ${res.status()}, ${ms} ms, continued: ${header}`);
const exported = await read("site-export", readFileSync((await (await saved).path())!)), slides = PAPER.split("\n\n---\n\n").length;
const said = await p.locator('p[role="status"]').filter({ hasText: /^PDF exported/ }).innerText();
check("the studio says which slides went on", header.split(",").length > 5 && said.trim().startsWith(`PDF exported. ${header.split(",").length} slides did not fit and continue on the next page.`), [said, header]);
check("more pages than slides", exported.length > slides, [exported.length, slides]);
await p.screenshot({ path: `${out}/site-studio-after-export.png` });
await p.getByRole("button", { name: /slides do not fit/ }).click();
const lines = (await p.locator("ul li").filter({ hasText: /^Slide \d+ / }).allInnerTexts()).map((l) => l.trim());
for (const l of lines) console.log("studio:", l);
const sixteen = lines.find((l) => l.startsWith("Slide 16 ")) ?? "";
check("the studio says that slide 16, with the address that is too long, is too wide", /too wide/.test(sixteen), sixteen);
await p.locator("ul li").filter({ hasText: /^Slide 16 / }).scrollIntoViewIfNeeded(); await p.screenshot({ path: `${out}/site-studio-slide-16.png` });
const [pub] = await db.select().from(publications), q = await ctx.newPage();
await q.goto(`${SITE}/p/${pub.slug}`, { waitUntil: "load" }); await q.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides")); await q.waitForTimeout(1500);
await q.keyboard.press("Control"); await q.waitForFunction(() => +getComputedStyle(document.documentElement).getPropertyValue("--wd-pages") > 0, null, { timeout: 10_000 });
const printed = await read("site-public", await q.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }));
check("the public page prints as many pages as the export has", printed.length === exported.length, [printed.length, exported.length]);
await b.close(); done(10);
