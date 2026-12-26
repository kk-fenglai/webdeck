// Temporary: a public page that nobody clicked in, opened and reloaded again and again while the machine is busy: does an arrow turn the slide.  press.mts <seconds>
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { slidesReader } from "@/lib/slides/frame";
import { build } from "./lib.mts";
const end = Date.now() + +process.argv[2] * 1000, b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--site-per-process"] });
const first = `<script>window.all=[];addEventListener("message",(e)=>{if(e.data.type==="wd:state")all.push([Math.round(performance.now()),e.data.focus,document.activeElement.tagName,document.hasFocus()])})</script>`;
const html = slidesReader({ html: build(["# A", "## B\n\n- one", "## C\n\n- two"].join("\n\n---\n\n"), "light", "en"), lang: "en", title: "x", langs: ["en"], end: "", head: first });
let load: any; const busy = () => { if (Date.now() < end && !process.env.IDLE) { load = spawn("node", ["--import", "tsx", "scripts/verify-fit.ts", "light", "signal"], { stdio: "ignore" }); load.on("exit", busy); } }; busy();
const n: Record<string, number> = {}, red: Record<string, number> = {};
await Promise.all(["opened", "reloaded", "opened", "reloaded"].map(async (how) => { while (Date.now() < end) {
  const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await page.route(/^https?:/, (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  await page.goto("http://deck/?mode=present");
  const begun = () => page.waitForFunction(() => "webdeck" in window).then(() => page.waitForTimeout(300));
  await begun(); if (how === "reloaded") { await page.reload(); await begun(); }
  n[how] = (n[how] ?? 0) + 1;
  const turned = async (ms: number) => page.waitForFunction(() => (window as any).webdeck.index === 2, null, { timeout: ms }).then(() => true, () => false);
  await page.keyboard.press("ArrowRight");
  if (!(await turned(2000))) { red[how] = (red[how] ?? 0) + 1;
    const f = page.frames()[1], now = await page.evaluate(() => [(window as any).all.slice(0, 3), document.activeElement!.tagName, document.hasFocus(), (window as any).webdeck.index]), inside = await f.evaluate(() => [document.hasFocus(), (window as any).webdeck?.index]).catch(String);
    await page.keyboard.press("ArrowRight"); console.log("NOT TURNED", how, JSON.stringify(now), "inside", JSON.stringify(inside), "a second press", await turned(2000)); }
  await page.close();
} }));
load?.removeAllListeners("exit"); load?.kill(); await b.close(); console.log("press:", JSON.stringify(n), "not turned:", JSON.stringify(red));
