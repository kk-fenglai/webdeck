#!/usr/bin/env node
// Renders the cover slide of every theme (except vault, which the app draws live in brand colours) to a 320x180 JPEG
// at apps/web/public/themes/<slug>.jpg, for the theme picker.
//   CHROMIUM_PATH=/path/to/chrome node scripts/theme-thumbs.mjs [slug ...]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "apps/web/public/themes");
const allSlugs = JSON.parse(readFileSync(join(root, "themes/index.json"), "utf8")).themes.map((t) => t.slug).filter((s) => s !== "vault");
const args = process.argv.slice(2);
const slugs = args.length ? args.filter((s) => s !== "vault") : allSlugs;
const fixture = readFileSync(join(root, "examples/fixtures/proposal-zh.md"), "utf8");
const work = mkdtempSync(join(tmpdir(), "webdeck-theme-thumbs-"));
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const slug of slugs) {
    const md = fixture.replace(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/, (_, fm) => `---\n${fm.split(/\r?\n/).filter((l) => !/^theme\s*:/.test(l)).join("\n")}\ntheme: ${slug}\n---\n`);
    const src = join(work, `${slug}.md`);
    const html = join(work, `${slug}.html`);
    writeFileSync(src, md);
    execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/build-deck.ts"), src, html]);
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 0.25 });
    await page.goto(`${pathToFileURL(html).href}?mode=present`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(outDir, `${slug}.jpg`), type: "jpeg", quality: 80 });
    await page.close();
    console.log(`${slug}.jpg`);
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
