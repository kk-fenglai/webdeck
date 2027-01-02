#!/usr/bin/env node
// Renders the cover slide of every theme (except vault, which the app draws live in brand colours) to a 320x180 JPEG
// at apps/web/public/themes/<slug>.jpg (zh) and apps/web/public/themes/en/<slug>.jpg (en), for the theme picker.
// List a new picture in apps/web/lib/ui/theme-pictures.ts, or the picker goes on drawing the theme without it.
//   CHROMIUM_PATH=/path/to/chrome node scripts/theme-thumbs.mjs [slug ...]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "apps/web/public/themes");
const known = JSON.parse(readFileSync(join(root, "themes/index.json"), "utf8")).themes.map((t) => t.slug);
const args = process.argv.slice(2);
const unknown = args.filter((s) => !known.includes(s));
if (unknown.length) {
  console.error(`unknown theme(s): ${unknown.join(", ")}. Known: ${known.join(", ")}`);
  process.exit(1);
}
if (args.includes("vault")) console.log("vault skipped: it is drawn live in brand colours");
const slugs = (args.length ? args : known).filter((s) => s !== "vault");
const fixtures = [
  { dir: outDir, label: "", md: readFileSync(join(root, "examples/fixtures/proposal-zh.md"), "utf8") },
  { dir: join(outDir, "en"), label: "en/", md: readFileSync(join(root, "examples/fixtures/proposal-en.md"), "utf8") },
];
// regenerate the theme bundle first so a new theme never renders from stale output
execFileSync(process.execPath, [join(root, "packages/deck/scripts/gen-runtime.mjs")]);
const work = mkdtempSync(join(tmpdir(), "webdeck-theme-thumbs-"));
for (const f of fixtures) mkdirSync(f.dir, { recursive: true });

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  for (const f of fixtures) {
    for (const slug of slugs) {
      const md = f.md.replace(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/, (_, fm) => `---\n${fm.split(/\r?\n/).filter((l) => !/^theme\s*:/.test(l)).join("\n")}\ntheme: ${slug}\n---\n`);
      const src = join(work, `${f.label.replace("/", "-")}${slug}.md`);
      const html = join(work, `${f.label.replace("/", "-")}${slug}.html`);
      writeFileSync(src, md);
      execFileSync(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "scripts/build-deck.ts"), src, html]);
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 0.25 });
      await page.goto(`${pathToFileURL(html).href}?mode=present`);
      await page.evaluate(() => document.fonts.ready);
      await page.addStyleTag({ content: ".wd-progress, .wd-counter, .wd-notes-panel { display: none !important; }" });
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(f.dir, `${slug}.jpg`), type: "jpeg", quality: 80 });
      await page.close();
      console.log(`${f.label}${slug}.jpg`);
    }
  }
} finally {
  await browser?.close();
  rmSync(work, { recursive: true, force: true });
}
