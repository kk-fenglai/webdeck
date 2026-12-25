#!/usr/bin/env node
// Changes slides by touch on the studio canvas at iPhone size, with real touch input. The canvas is the app's own
// component, mounted without a server.
//   CHROMIUM_PATH=/path/to/chrome node --import tsx scripts/e2e-phone-swipe.mjs [--out dir]
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle } from "esbuild";
import { chromium } from "playwright-core";
import { buildDeck } from "../packages/deck/src/markdown.ts";
import { themeCss } from "../packages/deck/src/theme-css.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "apps/web");
const oi = process.argv.indexOf("--out");
const out = oi >= 0 && resolve(process.argv[oi + 1]);
if (out) mkdirSync(out, { recursive: true });

const { outputFiles } = await bundle({
  stdin: {
    contents: `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { Canvas } from "@/components/studio/canvas";
      function Studio({ html, mode, md }) {
        const [current, setCurrent] = useState(null);
        const [source, onSource] = useState(md);
        const edit = md && { source, onSource, locked: false, undo: () => false, redo: () => false, save: () => {} };
        window.selected = current;
        window.select = setCurrent;
        return <Canvas html={html} mode={mode} onMode={() => {}} current={current} onSelect={setCurrent} edit={edit} />;
      }
      window.mount = (props) => createRoot(document.getElementById("studio")).render(<Studio {...props} />);`,
    resolveDir: web, loader: "tsx",
  },
  alias: { "@": web }, bundle: true, write: false, format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
});

const rows = Array.from({ length: 6 }, (_, i) => `| WT-${500 + i}-B | 52 × 36 × 28 cm | 24 pcs | 12.5 kg | 12,960 pcs |`).join("\n");
const SLIDES = [
  "<!-- .class: cover -->\n# Flasks for Europe",
  "## Delivery\n\n- Samples\n- Order\n\n<p class=\"wd-step\">First</p>\n<p class=\"wd-step\">Second</p>",
  `## Packing\n\n| Model | Carton | Pieces | Weight | Load |\n| --- | --- | --- | --- | --- |\n${rows}`,
  "## Contact\n\nWrite to us.",
];
const MD = `---\ntitle: Phone\nlang: en\ntheme: vault\n---\n${SLIDES.join("\n\n---\n\n")}\n`;
const html = buildDeck(MD, { for: "studio", themeCss }).html;
const editable = buildDeck(MD, { for: "studio", editable: true, themeCss }).html;
// the utility classes the canvas is laid out with
const LAYOUT = `*{box-sizing:border-box}body{margin:0}#studio{position:fixed;inset:0}.relative{position:relative}.absolute{position:absolute}.shrink-0{flex-shrink:0}.justify-between{justify-content:space-between}
.flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1}.h-full{height:100%}.w-full{width:100%}.min-h-0{min-height:0}.items-center{align-items:center}.justify-center{justify-content:center}
.items-stretch{align-items:stretch}.overflow-hidden{overflow:hidden}[class*="container-type"]{container-type:size}iframe.aspect-video{aspect-ratio:16/9;width:min(100cqw,calc(100cqh*16/9));border:0}
.left-0{left:0}.top-0{top:0}.origin-top-left{transform-origin:0 0}`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
let failed = 0;
const check = (name, got, want) => { const ok = got === want; if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${got}, want ${want}`}`); };

async function open(viewport, mode, md) {
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await context.route(/^https?:/, (r) => r.abort());
  const page = await context.newPage();
  page.on("pageerror", (e) => check("no script error", e.message, ""));
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${LAYOUT}</style><div id="studio"></div>`);
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate((props) => window.mount(props), { html: md ? editable : html, mode, md });
  const slides = await (await page.waitForSelector("iframe")).contentFrame();
  await slides.waitForFunction(() => !!window.webdeck);
  await page.waitForTimeout(100);
  const cdp = await context.newCDPSession(page);
  const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  const settle = () => page.waitForTimeout(150);
  /** One finger by (dx, dy) over the middle of the slide, or of `on`; with `second`, another finger stays down beside it. */
  const swipe = async (dx, dy = 0, second = false, on = page.locator("iframe")) => {
    const box = await on.boundingBox();
    const x = box.x + box.width / 2 - dx / 2, y = box.y + box.height / 2 - dy / 2;
    const at = (k) => [{ x: x + dx * k, y: y + dy * k, id: 0 }, ...(second ? [{ x: x + 5, y: y + 40, id: 1 }] : [])];
    await send("touchStart", at(0));
    for (let k = 1; k <= 6; k++) await send("touchMove", at(k / 6));
    await send("touchEnd", []);
    await settle();
  };
  const tap = async () => { const box = await page.locator("iframe").boundingBox(); await page.touchscreen.tap(box.x + box.width * 0.8, box.y + box.height / 2); await settle(); };
  return { page, slides, context, swipe, tap, shown: () => slides.evaluate(() => window.webdeck.index), selected: () => page.evaluate(() => (window.selected === null ? null : window.selected + 1)) };
}

try {
  for (const [name, viewport] of [["portrait", { width: 390, height: 664 }], ["landscape", { width: 844, height: 340 }]]) {
    const s = await open(viewport, "present");
    for (const want of [2, 3, 4]) {
      await s.swipe(-160);
      check(`${name}: a swipe to the left shows slide ${want}`, await s.shown(), want);
      check(`${name}: and selects it in the studio`, await s.selected(), want);
      if (out) await s.page.screenshot({ path: join(out, `${name}-${want}.png`) });
    }
    await s.swipe(-160);
    check(`${name}: the last slide stays`, await s.shown(), 4);
    await s.swipe(160);
    check(`${name}: a swipe to the right goes back`, await s.shown(), 3);
    await s.swipe(-20);
    check(`${name}: a finger that hardly moved changes nothing`, await s.shown(), 3);
    await s.swipe(-50, 120);
    check(`${name}: neither does one that moved down`, await s.shown(), 3);
    await s.swipe(-160, 0, true);
    check(`${name}: neither do two fingers`, await s.shown(), 3);
    await s.tap();
    check(`${name}: a tap selects the slide it is on`, await s.selected(), 3);
    await s.page.evaluate(() => window.select(0));
    await s.page.waitForTimeout(150);
    check(`${name}: a slide picked from the list is shown`, await s.shown(), 1);
    await s.swipe(160);
    check(`${name}: the first slide stays`, await s.shown(), 1);
    await s.context.close();
  }
  {
    const s = await open({ width: 390, height: 664 }, "present", MD);
    await s.page.evaluate(() => window.select(3));
    await s.page.waitForTimeout(400);
    const text = s.slides.getByText("Write to us."), heading = s.slides.getByRole("heading", { name: "Contact" });
    const editing = () => s.slides.evaluate(() => document.activeElement.isContentEditable && document.activeElement.textContent);
    const { x, y, height } = await text.boundingBox();
    await s.page.touchscreen.tap(x + 20, y + height / 2);
    await s.page.waitForTimeout(150);
    check("editing: a tap on a text edits it", await editing(), "Write to us.");
    await s.swipe(160, 0, false, text);
    check("editing: a swipe in that text stays on its slide", await s.shown(), 4);
    check("editing: and the text is still being edited", await editing(), "Write to us.");
    await s.swipe(160, 0, false, heading);
    check("editing: a swipe beside that text changes the slide", await s.shown(), 3);
    await s.page.evaluate(() => window.select(3));
    await s.page.waitForTimeout(400);
    await s.slides.evaluate(() => document.activeElement.blur());
    await s.swipe(160, 0, false, text);
    check("editing: a swipe over a text that is not being edited changes the slide", await s.shown(), 3);
    await s.context.close();
  }
  const s = await open({ width: 390, height: 664 }, "web");
  await s.swipe(-160);
  check("web page: a swipe sideways selects nothing", await s.selected(), null);
  await s.context.close();
} finally {
  await browser.close();
}
if (failed) { console.error(`${failed} failed`); process.exit(1); }
