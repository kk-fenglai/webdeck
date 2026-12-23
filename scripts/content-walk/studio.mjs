// Editing in the studio, and the home page's cards. Run on both trees.
import { base, check, done, launch, note, plan, seed, shots, signIn } from "./lib.mjs";
plan(7); const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" }); await signIn(ctx);
const errors = []; const p = await ctx.newPage(); p.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 240)); }); p.on("pageerror", (e) => errors.push("page: " + e.message));
await p.goto(`${base}/slides/${seed.plain.id}`);
const frame = async () => { const f = await (await p.waitForSelector('iframe[title="preview"]')).contentFrame(); await f.waitForFunction(() => !!window.webdeck && document.querySelectorAll("section.slide").length > 0); return f; };
let f = await frame(); await p.waitForTimeout(500);
const saved = () => p.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/slides/"), { timeout: 8000 }).then((r) => r.ok(), () => false);
const text = () => f.evaluate(() => document.querySelector(".wd-deck").innerText.replace(/\u200b/g, ""));
const type = async (at, s) => { await at.click(); await p.keyboard.press("End"); const w = saved(); await p.keyboard.type(s); return w; };
const tag = String(Date.now()).slice(-4);
check("typing in a heading is saved", await type(f.locator("h2[data-wd-at]", { hasText: "Prices" }), ` ${tag}`));
await p.keyboard.press("Control+z"); await p.waitForTimeout(900); f = await frame(); note("after undo the heading is", (await f.locator("h2").first().textContent()));
await p.keyboard.press("Control+Shift+z"); await p.waitForTimeout(900); f = await frame();
check("typing in a table cell is saved", await type(f.locator("td[data-wd-at]", { hasText: "A1" }).first(), "x"));
const li = f.locator("li [data-wd-at]", { hasText: "second point" }).first(); await li.click(); await p.keyboard.press("End"); const w = saved(); await p.keyboard.press("Enter"); await p.keyboard.type(`third ${tag}`); check("Enter adds a list item", await w);
const scrolled = await f.evaluate(() => scrollY); await p.waitForTimeout(1500); check("the page does not jump while editing", Math.abs((await f.evaluate(() => scrollY)) - scrolled) < 3);
await p.reload(); f = await frame(); const t = await text(); check("all of it is there after a reload", new RegExp(`Prices[^\\n]* ${tag}`).test(t) && t.includes("A1x") && t.includes(`third ${tag}`), t.slice(150, 330).replace(/\s+/g, " "));
await f.locator("section.slide").nth(2).click({ position: { x: 300, y: 30 } }); await p.waitForTimeout(400); note("clicking slide 3 selects", await p.evaluate(() => [...document.querySelectorAll("nav button")].findIndex((x) => x.getAttribute("aria-current") || x.getAttribute("aria-pressed") === "true")));
await p.screenshot({ path: `${shots}/studio-web.png` });
await p.locator(".lang button").first().click(); f = await frame(); await p.waitForTimeout(500); check("presentation view shows one slide", (await f.evaluate(() => webdeck.mode)) === "present"); await p.screenshot({ path: `${shots}/studio-present.png` });
await p.goto(`${base}/slides/${Object.values(seed.themes)[1].id}`); f = await frame(); await p.waitForTimeout(500); check("charts and values are drawn", (await f.locator(".wd-chart svg").count()) > 0 && (await f.locator(".wd-v").count()) > 5, [await f.locator(".wd-chart svg").count(), await f.locator(".wd-v").count()]);
await f.locator(".wd-v").first().click(); await p.waitForTimeout(500); note("clicking a value opens the data panel", await p.locator("section[aria-label='Data']").count());
{ const r = await ctx.request.get(`${base}/api/decks/${seed.evil.id}/preview`); note("preview csp", (r.headers()["content-security-policy"] ?? "none").slice(0, 90)); }
{ const h = await ctx.newPage(); h.on("console", (m) => { if (m.type() === "error") errors.push("home: " + m.text().slice(0, 200)); }); await h.goto(`${base}/home`, { waitUntil: "load" }); await h.waitForTimeout(1500); await h.screenshot({ path: `${shots}/home.png` }); note("covers on the home page", await h.locator("iframe").count()); }
console.log("console errors:", JSON.stringify([...new Set(errors)], null, 1));
await done(b);
