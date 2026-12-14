#!/usr/bin/env node
// Builds every fixture deck in every theme with the web app's builder, then checks present mode for overflow and the
// web form (desktop and phone) for sideways scroll, content left hidden and text contrast, and saves web-form screenshots for review.
// Regenerates the theme bundle first, so edits to themes/ show up without another step.
//   CHROMIUM_PATH=/path/to/chrome node scripts/verify-themes.mjs [--out dir] [slug ...]
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const oi = args.indexOf("--out");
const out = resolve(oi >= 0 ? args.splice(oi, 2)[1] : join(tmpdir(), "webdeck-verify-themes"));
const allSlugs = JSON.parse(readFileSync(join(root, "themes/index.json"), "utf8")).themes.map((t) => t.slug);
const slugs = args.length ? args : allSlugs;
const fixtures = [join(root, "examples/intro.md"), ...readdirSync(join(root, "examples/fixtures")).filter((f) => f.endsWith(".md")).map((f) => join(root, "examples/fixtures", f))];
mkdirSync(out, { recursive: true });
execFileSync("node", [join(root, "packages/deck/scripts/gen-runtime.mjs")]);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const problems = [];

for (const slug of slugs) {
  for (const fx of fixtures) {
    const name = `${slug}--${fx.split(/[\\/]/).pop().replace(/\.md$/, "")}`;
    const md = readFileSync(fx, "utf8").replace(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/, (_, fm) => `---\n${fm.split(/\r?\n/).filter((l) => !/^theme\s*:/.test(l)).join("\n")}\ntheme: ${slug}\n---\n`);
    const src = join(out, `${name}.md`);
    writeFileSync(src, md);
    if (existsSync(fx.replace(/\.md$/, ".data.json"))) copyFileSync(fx.replace(/\.md$/, ".data.json"), join(out, `${name}.data.json`));
    execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/build-deck.ts"), src, join(out, `${name}.html`)]);
    const url = pathToFileURL(join(out, `${name}.html`)).href;

    const desk = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await desk.goto(`${url}?mode=present`);
    await desk.evaluate(() => document.fonts.ready);
    for (const o of await desk.evaluate(() => [...document.querySelectorAll(".slide")].flatMap((s, i) => {
      const box = s.getBoundingClientRect();
      const scale = box.width / s.offsetWidth;
      const over = [...s.querySelectorAll("*")].filter((el) => {
        if (el.closest(".notes")) return false;
        const r = el.getBoundingClientRect();
        return r.width && (r.bottom > box.bottom + scale || r.right > box.right + scale);
      });
      return over.length ? [`slide ${i + 1}: ${over.length} element(s) past the slide edge, first <${over[0].tagName.toLowerCase()}> "${over[0].textContent.trim().slice(0, 40)}"`] : [];
    }))) problems.push(`${name} present: ${o}`);
    await desk.close();

    for (const [label, viewport, deviceScaleFactor] of [["desktop", { width: 1280, height: 800 }, 1], ["phone", { width: 390, height: 844 }, 2]]) {
      const page = await browser.newPage({ viewport, deviceScaleFactor });
      const bad = (msg) => problems.push(`${name} web ${label}: ${msg}`);
      await page.goto(url);
      await page.evaluate(() => document.fonts.ready);
      const mode = await page.evaluate(() => window.webdeck.mode);
      if (mode !== "web") bad(`default mode is ${mode}, expected web`);

      // with motion on: scroll the whole page the way a reader would, then every entrance must have finished
      await page.evaluate(async () => {
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight / 2) { window.scrollTo(0, y); await frame(); await frame(); }
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
      const hidden = () => [...document.querySelectorAll(".wd-rv")].filter((el) => !el.closest(".wd-fold") && getComputedStyle(el).opacity < 0.99);
      await page.waitForFunction(`(${hidden})().length === 0`, null, { timeout: 5000 }).catch(() => {});
      const stuck = await page.evaluate(`(${hidden})().map((el) => el.tagName.toLowerCase() + ' "' + el.textContent.trim().slice(0, 30) + '"')`);
      if (stuck.length) bad(`${stuck.length} .wd-rv element(s) still hidden after scrolling the whole page, first <${stuck[0]}>`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (wide > 1) bad(`page scrolls sideways by ${wide}px`);

      // with motion off the tone switches at once: check each section's body text against the page background, and shoot it.
      // The background is on <body> and follows the current section, so a plain full-page shot would paint every
      // section in the last one's tone; the sections are shot one by one and stacked instead.
      await page.emulateMedia({ reducedMotion: "reduce" });
      const shots = [];
      for (let n = 1; n <= await page.evaluate(() => window.webdeck.total); n++) {
        const section = await page.evaluate((n) => {
          window.webdeck.go(n);
          const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
          const paint = (...colors) => { for (const c of colors) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); } return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
          const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const bg = getComputedStyle(document.body).backgroundColor;
          const back = lum(paint("#fff", bg));
          const frame = document.getElementById(`slide-${n}`);
          let worst = null;
          for (const el of frame.querySelectorAll("p, li, td")) {
            if (el.closest(".notes") || !el.textContent.trim()) continue;
            const front = lum(paint("#fff", bg, getComputedStyle(el).color));
            const ratio = (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
            if (!worst || ratio < worst.ratio) worst = { ratio, el: `<${el.tagName.toLowerCase()}> "${el.textContent.trim().slice(0, 30)}"` };
          }
          const r = frame.getBoundingClientRect();
          return { worst, clip: { x: 0, y: r.top + window.scrollY, width: window.innerWidth, height: r.height } };
        }, n);
        if (section.worst && section.worst.ratio < 4.5) bad(`section ${n}: body text contrast ${section.worst.ratio.toFixed(2)} is below 4.5, ${section.worst.el}`);
        shots.push((await page.screenshot({ clip: section.clip, fullPage: true })).toString("base64"));
      }
      await page.setContent(`<body style="margin:0">${shots.map((b) => `<img style="display:block;width:100%" src="data:image/png;base64,${b}">`).join("")}`);
      await page.screenshot({ path: join(out, `${name}--web-${label}.png`), fullPage: true });
      await page.close();
    }
  }
}
await browser.close();

console.log(`screenshots: ${out}`);
if (problems.length) {
  console.error(problems.map((p) => `✗ ${p}`).join("\n"));
  process.exit(1);
}
console.log(`✓ ${slugs.length} themes × ${fixtures.length} decks: present mode fits, web form checks pass`);
