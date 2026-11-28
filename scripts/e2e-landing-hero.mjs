#!/usr/bin/env node
// Checks the landing hero's dot-matrix hands in a real browser, against a running site.
//   CHROMIUM_PATH=/path/to/chrome node scripts/e2e-landing-hero.mjs <base-url> [--out dir]
// Time is driven through window.__render with reduced motion on, so every frame checked is deterministic.
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const base = process.argv[2];
if (!base) throw new Error("usage: e2e-landing-hero.mjs <base-url> [--out dir]");
const oi = process.argv.indexOf("--out");
const out = resolve(oi >= 0 ? process.argv[oi + 1] : join(tmpdir(), "webdeck-e2e-landing-hero"));
mkdirSync(out, { recursive: true });

let step = 0;
const ok = (msg) => console.log(`ok ${++step}  ${msg}`);
function assert(cond, msg) { if (!cond) throw new Error(`FAIL: ${msg}`); }

/** Share of dark pixels in a region given as fractions of the canvas. */
const ink = (page, x0, y0, x1, y1) => page.evaluate(([x0, y0, x1, y1]) => {
  const c = document.querySelector("#hero canvas");
  const x = Math.floor(x0 * c.width), y = Math.floor(y0 * c.height);
  const w = Math.floor((x1 - x0) * c.width), h = Math.floor((y1 - y0) * c.height);
  const d = c.getContext("2d").getImageData(x, y, w, h).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
  return n / (w * h);
}, [x0, y0, x1, y1]);
const frame = (page, t) => page.evaluate((t) => {
  window.__render(t);
  return document.querySelector("#hero canvas").toDataURL();
}, t);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const errors = [];
const open = async (viewport, reducedMotion) => {
  const ctx = await browser.newContext({ viewport, reducedMotion, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForFunction(() => typeof window.__render === "function");
  return page;
};
const hasInk = (page) => page.waitForFunction(() => {
  const c = document.querySelector("#hero canvas");
  const d = c.getContext("2d").getImageData(0, Math.floor(c.height * 0.45), Math.floor(c.width * 0.3), Math.floor(c.height * 0.2)).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 128) return true;
  return false;
});

const still = await open({ width: 1440, height: 900 }, "reduce");
await hasInk(still);
ok("the hand sheet loads and the canvas draws from it");

const f0 = await frame(still, 0);
const [left, right, gap, copy] = [await ink(still, 0.05, 0.4, 0.4, 0.7), await ink(still, 0.6, 0.4, 0.95, 0.7), await ink(still, 0.47, 0, 0.53, 1), await ink(still, 0.42, 0.34, 0.58, 0.43)];
assert(left > 0.03 && right > 0.03, `both hands are drawn (left ${left.toFixed(3)}, right ${right.toFixed(3)})`);
assert(gap === 0, `the centre column stays empty (${gap})`);
assert(copy === 0, `no dots behind the subline (${copy})`);
ok(`t=0: left ${left.toFixed(3)}, right ${right.toFixed(3)}, centre and copy zone empty`);
await still.screenshot({ path: join(out, "desktop-t0.png") });

assert(await frame(still, 0) === f0, "the same t gives the same frame");
assert(await frame(still, 20) === f0, "t=20 wraps to t=0, so the loop is seamless");
ok("render is deterministic and the 20 s loop closes");

const leftAt = async (t) => (await frame(still, t), [await ink(still, 0, 0.3, 0.45, 0.8), await ink(still, 0.55, 0.3, 1, 0.8)]);
const [l0, r0] = await leftAt(0);
const [l8, r8] = await leftAt(8);
await still.screenshot({ path: join(out, "desktop-t8-both-open.png") });
assert(Math.abs(l8 - l0) > 0.003 && Math.abs(r8 - r0) > 0.003, `both hands change pose by t=8 (left ${l0.toFixed(4)}→${l8.toFixed(4)}, right ${r0.toFixed(4)}→${r8.toFixed(4)})`);
ok("both hands are in the open pose at t=8");
await frame(still, 3.2);
await still.screenshot({ path: join(out, "desktop-t3.2-right-dissolving.png") });
await frame(still, 0);

await still.getByRole("button", { name: "中文" }).click();
await still.waitForFunction(() => document.documentElement.lang === "zh-CN");
const zh = await still.locator("#hero h1").innerText();
assert(/一句话生成/.test(zh) && /一个链接发出/.test(zh), `Chinese headline shows (${zh})`);
await still.screenshot({ path: join(out, "desktop-zh.png") });
await still.getByRole("button", { name: "EN" }).click();
await still.waitForFunction(() => document.documentElement.lang === "en");
assert(/one sentence/i.test(await still.locator("#hero h1").innerText()), "English headline shows");
ok("the language switch swaps the hero copy");

assert((await still.locator("#hero a", { hasText: "Start free" }).getAttribute("href")) === "/login?mode=register", "the CTA goes to sign-up");
await still.evaluate(() => window.scrollTo(0, document.querySelector("#hero").offsetHeight));
await still.waitForFunction(() => document.querySelector("#nav-bar").classList.contains("stuck"));
await still.screenshot({ path: join(out, "desktop-stuck-nav.png") });
ok("CTA links to sign-up and the nav sticks after the hero");
await still.context().close();

const live = await open({ width: 1440, height: 900 }, "no-preference");
await hasInk(live);
const shot = () => live.evaluate(() => document.querySelector("#hero canvas").toDataURL());
const a = await shot();
await live.waitForTimeout(600);
assert(await shot() !== a, "the canvas animates on its own");
await live.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await live.waitForTimeout(400);
const b = await shot();
await live.waitForTimeout(600);
assert(await shot() === b, "the loop pauses while the hero is off screen");
ok("the loop runs in view and pauses off screen");
await live.context().close();

const phone = await open({ width: 390, height: 844 }, "reduce");
await hasInk(phone);
await frame(phone, 0);
assert(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll on a phone");
assert(await ink(phone, 0, 0.55, 1, 0.8) > 0.02, "hands sit in the lower band on a portrait screen");
assert(await ink(phone, 0.1, 0.27, 0.9, 0.39) === 0, "no dots behind the copy on a portrait screen");
await phone.screenshot({ path: join(out, "phone-t0.png") });
ok("phone: hands under the CTA, copy clear, no sideways scroll");
await phone.context().close();

await browser.close();
assert(errors.length === 0, `no console errors: ${errors.join(" | ")}`);
ok("no console or page errors");
console.log(`screenshots in ${out}`);
