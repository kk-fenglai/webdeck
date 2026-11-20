#!/usr/bin/env node
// Builds every fixture deck in every theme with the web app's builder, checks for overflow, and saves screenshots for review.
// Regenerates the theme bundle first, so edits to themes/ show up without another step.
//   CHROMIUM_PATH=/path/to/chrome node scripts/verify-themes.mjs [--out dir] [slug ...]
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
    const name = `${slug}--${fx.split("/").pop().replace(/\.md$/, "")}`;
    const md = readFileSync(fx, "utf8").replace(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/, (_, fm) => `---\n${fm.split(/\r?\n/).filter((l) => !/^theme\s*:/.test(l)).join("\n")}\ntheme: ${slug}\n---\n`);
    const src = join(out, `${name}.md`);
    writeFileSync(src, md);
    if (existsSync(fx.replace(/\.md$/, ".data.json"))) copyFileSync(fx.replace(/\.md$/, ".data.json"), join(out, `${name}.data.json`));
    execFileSync(join(root, "node_modules/.bin/tsx"), [join(root, "scripts/build-deck.ts"), src, join(out, `${name}.html`)]);
    const url = `file://${join(out, `${name}.html`)}`;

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

    const read = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await read.goto(`${url}?mode=read`);
    await read.evaluate(() => document.fonts.ready);
    await read.screenshot({ path: join(out, `${name}--desktop.png`), fullPage: true });
    await read.close();

    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await phone.goto(`${url}?mode=read`);
    await phone.evaluate(() => document.fonts.ready);
    const wide = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (wide > 1) problems.push(`${name} phone: page scrolls sideways by ${wide}px`);
    await phone.screenshot({ path: join(out, `${name}--phone.png`), fullPage: true });
    await phone.close();
  }
}
await browser.close();

console.log(`screenshots: ${out}`);
if (problems.length) {
  console.error(problems.map((p) => `✗ ${p}`).join("\n"));
  process.exit(1);
}
console.log(`✓ ${slugs.length} themes × ${fixtures.length} decks: no overflow`);
