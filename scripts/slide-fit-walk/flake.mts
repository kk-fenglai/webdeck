// Temporary: prints slides that fit again and again, with and without the pages for paper, and keeps the files that differ.
//   flake.mts <normal|slow|busy> <seconds> <folder>
import { writeFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { slidesReader } from "@/lib/slides/frame";
import { build, launch } from "./lib.mts";
const [how, seconds, out] = process.argv.slice(2), b = await launch(), end = Date.now() + +seconds * 1000;
const dots = (n: number) => Array.from({ length: n }, (_, i) => `- w${i}; point that has some words to it`).join("\n");
const md = [`# Cover`, `## Fits\n\n${dots(3)}`, `<!-- .class: split -->\n\n## Fits\n\n### A\n\n${dots(2)}\n\n### B\n\n${dots(2)}`].join("\n\n---\n\n");
const body = slidesReader({ html: build(md, "light", "en"), lang: "en", title: "x", langs: ["en"], end: "", head: "" });
const pdf = (p: Page) => p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true });
const bytes = (f: Buffer) => f.toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, "");
const open = async () => {
  const page = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: process.env.STILL ? "reduce" : null });
  if (how === "slow") await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await page.route(/^https?:/, (r) => (r.request().url().startsWith("http://deck/") ? r.fulfill({ contentType: "text/html; charset=utf-8", body }) : r.abort()));
  await page.addInitScript("window.__name = (f) => f"); await page.goto("http://deck/");
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"));
  return { page, slides: page.frames()[1] };
};
let last = true, runs = 0, red = 0; const seen: Record<string, number> = {};
const others = how === "busy" ? [0, 1].map(async () => { while (Date.now() < end) { const { page } = await open(); await pdf(page); await page.close(); } }) : [];
while (Date.now() < end) {
  const [{ page, slides }, plain] = await Promise.all([open(), open()]);
  await page.keyboard.press("Control"); await page.waitForTimeout(100);
  await plain.slides.evaluate(() => addEventListener("beforeprint", (e) => e.stopImmediatePropagation(), true));
  const look = (f: typeof slides) => f.evaluate(() => { const h = document.querySelector("h1")!, c = getComputedStyle(h); return [h.className, c.transform, c.opacity, c.willChange, c.translate, document.getAnimations().map((a) => (a as any).transitionProperty + " " + a.playState + " " + Math.round(+a.currentTime!) + " " + ((a.effect as KeyframeEffect).target as Element).tagName).join()].join(" | "); });
  const la = await look(slides), t0 = Date.now(); const lb0 = await look(plain.slides);
  const fa = await pdf(page), lb = await look(plain.slides), fb = await pdf(plain.page), a = bytes(fa), c = bytes(fb); runs++;
  for (const x of [`with ${a.length}`, `plain ${c.length}`]) seen[x] = (seen[x] ?? 0) + 1;
  if (process.env.SAY && (runs < 4 || (a === c) !== last)) console.log(a === c ? "same" : "DIFFERS", "\n  with :", la, "\n  plain:", lb0, "\n  plain", Date.now() - t0, "ms later:", lb); last = a === c;
  if (a !== c) { red++; if (red < 4) { writeFileSync(`${out}/${how}-${red}-with.pdf`, fa); writeFileSync(`${out}/${how}-${red}-plain.pdf`, fb); } }
  void slides; await page.close(); await plain.page.close();
}
await Promise.all(others); await b.close();
console.log(how, runs, "runs,", red, "differ", JSON.stringify(seen));
