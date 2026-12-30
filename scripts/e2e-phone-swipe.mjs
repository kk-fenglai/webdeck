#!/usr/bin/env node
// Changes slides by touch on the studio canvas at iPhone size, with real touch input, then in the whole studio: by swipe
// and with the slide buttons, together with undo and redo. Both are the app's own components, mounted without a server:
// the studio's server actions and the router are stand-ins, and every save is accepted.
//   CHROMIUM_PATH=/path/to/chrome node --import tsx scripts/e2e-phone-swipe.mjs [--out dir]
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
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
        const edit = md && { source, latest: source, look: "fixture", onSource, busy() {}, locked: false, replacing: false, undo: () => false, redo: () => false, save: () => {} };
        window.selected = current;
        window.select = setCurrent;
        return <Canvas html={html} mode={mode} onMode={() => {}} current={current} total={4} onSelect={setCurrent} edit={edit} />;
      }
      window.mount = (props) => createRoot(document.getElementById("studio")).render(<Studio {...props} />);`,
    resolveDir: web, loader: "tsx",
  },
  alias: { "@": web }, bundle: true, write: false, format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
});

const actions = {
  name: "server actions",
  setup: (b) => b.onLoad({ filter: /actions\.ts$/ }, ({ path }) => {
    const names = [...readFileSync(path, "utf8").matchAll(/^export async function (\w+)/gm)].map((m) => m[1]);
    return { contents: names.map((n) => `export const ${n} = (...args) => window.action("${n}", args);`).join("\n"), loader: "js" };
  }),
};
const { outputFiles: studioFiles } = await bundle({
  stdin: {
    contents: `
      import { createRoot } from "react-dom/client";
      import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
      import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
      import { SlidesStudio } from "@/components/slides-studio";
      const router = { push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };
      const search = new URLSearchParams();
      window.action = async (name, [, markdown]) => {
        if (name !== "saveReportText") throw new Error("the studio called " + name);
        return { ok: true, value: { markdown, mark: "saved", changedAt: new Date().toISOString() } };
      };
      window.mount = ({ markdown, themeCss }) => createRoot(document.getElementById("studio")).render(
        <AppRouterContext.Provider value={router}><SearchParamsContext.Provider value={search}>
          <SlidesStudio deck={{ id: "d1", space: "s", title: "Phone", theme: "vault", lang: "en", period: "", departmentId: null, department: "", owner: "", submitted: false, customerName: "", customerCountry: "" }}
            markdown={markdown} mark="opened" changedAt="2026-12-25T00:00:00.000Z" themeCss={themeCss} data={{ values: {}, charts: {} }} messages={[]} files={{}} internal={{}} people={{}} me="u1"
            access={{ level: "manage", docDefaults: { watermark: false, download: "download", addCollaborators: "manage" }, space: null }} watermark={null} brand={{}} versions={[]} liveVersion={null}
            currentVersion={null} publication={null} lock={{ state: "free", versionId: null }} slots={{ publish: "", analytics: "", languages: "" }} />
        </SearchParamsContext.Provider></AppRouterContext.Provider>);`,
    resolveDir: web, loader: "tsx",
  },
  alias: { "@": web }, bundle: true, write: false, format: "iife", jsx: "automatic", plugins: [actions], define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
});
const styles = await compile(readFileSync(join(web, "app/globals.css"), "utf8"), { base: join(web, "app"), onDependency() {} });
const STYLES = styles.build(new Scanner({ sources: [{ base: join(web, "components"), pattern: "**/*.tsx", negated: false }] }).scan());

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

/** `script` mounted with `props` on a phone, and what a finger does there. */
async function open(viewport, { script, css, props, desktop = false }) {
  const context = await browser.newContext(desktop ? { viewport } : { viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await context.route(/^https?:/, (r) => {
    const { host, pathname } = new URL(r.request().url());
    if (host !== "studio.test") return r.abort();
    if (pathname === "/api/pages/d1/lock") return r.fulfill({ json: { state: "free", versionId: null } });
    return r.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="studio"></div>` });
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => check("no script error", e.message, ""));
  await page.goto("http://studio.test/");
  await page.addScriptTag({ content: script });
  await page.evaluate((props) => window.mount(props), props);
  let slides;
  /** Another view is another frame. */
  const find = async () => { slides = await (await page.waitForSelector("iframe")).contentFrame(); await slides.waitForFunction(() => !!window.webdeck); };
  await find();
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
  return { page, get slides() { return slides; }, find, context, swipe, tap, shown: () => slides.evaluate(() => window.webdeck.index), selected: () => page.evaluate(() => (window.selected === null ? null : window.selected + 1)) };
}

const canvas = (viewport, mode, md) => open(viewport, { script: outputFiles[0].text, css: LAYOUT, props: { html: md ? editable : html, mode, md } });
const studio = (viewport, desktop, markdown = MD) => open(viewport, { script: studioFiles[0].text, css: STYLES, props: { markdown, themeCss: themeCss("vault") }, desktop });
const view = (s, name) => s.page.getByRole("group", { name: "Preview mode" }).getByRole("button", { name }).click();
const pager = (s) => s.page.getByRole("group", { name: "Change slide" });
const PHONES = [["portrait", { width: 390, height: 664 }], ["landscape", { width: 844, height: 340 }]];

try {
  for (const [name, viewport] of PHONES) {
    const s = await canvas(viewport, "present");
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
    const s = await canvas({ width: 390, height: 664 }, "present", MD);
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
  {
    const s = await canvas({ width: 390, height: 664 }, "web");
    await s.swipe(-160);
    check("web page: a swipe sideways selects nothing", await s.selected(), null);
    await s.context.close();
  }
  for (const [name, viewport] of PHONES) for (const mode of ["present", "web"]) {
    const s = await studio(viewport);
    const at = `studio, ${name}, ${mode === "web" ? "web page" : "slides"}`;
    // the preview is loaded again after undo and redo, a moment later
    const settle = async () => { await s.page.waitForTimeout(700); await s.find(); };
    const picked = () => s.page.evaluate(() => [...document.querySelectorAll("aside nav button")].findIndex((b) => b.getAttribute("aria-current") === "true") + 1);
    const both = async () => `${await s.shown()}, ${await picked()}`;
    const last = () => s.slides.evaluate(() => [...document.querySelectorAll("section.slide")].at(-1).querySelector("p").textContent);
    const press = async (label) => { await s.page.getByRole("button", { name: label, exact: true }).tap(); await settle(); };
    const edit = async () => {
      const box = await s.slides.getByText("Write to us.").boundingBox();
      await s.page.touchscreen.tap(box.x + 10, box.y + box.height / 2);
      await s.page.keyboard.press("End");
      await s.page.keyboard.type(" Today");
      await settle();
    };
    await s.page.getByRole("group", { name: "Preview mode" }).getByRole("button", { name: mode === "web" ? "Web page" : "Slides" }).tap();
    await s.page.waitForTimeout(700);
    await s.find();
    if (mode === "present") {
      for (let n = 0; n < 3; n++) await s.swipe(-140);
      await settle();
      await edit();
      check(`${at}: a text is changed on slide 4`, `${await last()} ${await both()}`, "Write to us. Today 4, 4");
      const heading = s.slides.getByRole("heading", { name: "Contact" });
      await s.swipe(140, 0, false, heading);
      await s.swipe(140);
      check(`${at}: two swipes back`, await both(), "2, 2");
      await press("Undo");
      check(`${at}: undo takes the change back and shows its slide`, `${await last()} ${await both()}`, "Write to us. 4, 4");
      await s.swipe(140);
      check(`${at}: a swipe after undo`, await both(), "3, 3");
      await press("Redo");
      check(`${at}: redo puts the change back and shows its slide`, `${await last()} ${await both()}`, "Write to us. Today 4, 4");
      if (out) await s.page.screenshot({ path: join(out, `studio-${name}-redo.png`) });
      await s.swipe(140);
      check(`${at}: a swipe after redo`, await both(), "3, 3");
      await s.swipe(-140);
      check(`${at}: and one the other way`, await both(), "4, 4");
    } else {
      await s.slides.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      await settle();
      await edit();
      check(`${at}: a text is changed`, await last(), "Write to us. Today");
      for (const [label, want] of [["Undo", "Write to us."], ["Redo", "Write to us. Today"]]) {
        await press(label);
        check(`${at}: ${label.toLowerCase()} changes the text`, await last(), want);
      }
    }
    await s.context.close();
  }
  for (const [name, viewport] of [...PHONES, ["small phone", { width: 320, height: 480 }], ["small phone on its side", { width: 568, height: 320 }], ["upright tablet", { width: 768, height: 1024 }]]) {
    const s = await studio(viewport), at = `buttons, ${name}`;
    check(`${at}: none beside the web page`, await pager(s).count(), 0);
    check(`web page, ${name}: no section list over it`, await s.slides.locator(".wd-nav").isVisible(), false);
    if (out) await s.page.screenshot({ path: join(out, `web-${name.replaceAll(" ", "-")}.png`) });
    await view(s, "Slides");
    await s.page.waitForTimeout(500);
    await s.find();
    const [up, down] = ["Previous slide", "Next slide"].map((n) => pager(s).getByRole("button", { name: n, exact: true }));
    const picked = () => s.page.evaluate(() => [...document.querySelectorAll("aside nav button")].findIndex((b) => b.getAttribute("aria-current") === "true") + 1);
    const state = async () => `${await s.shown()}, ${await picked()}, ${await pager(s).locator("span").textContent()}, ${await up.isEnabled()}, ${await down.isEnabled()}`;
    const press = async (b) => { const r = await b.boundingBox(); await s.page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await s.page.waitForTimeout(200); };
    const number = pager(s).locator("span");
    const places = () => Promise.all([up, down, number, s.page.locator("iframe"), s.page.locator("main")].map(async (l) => {
      const { x, y, width, height } = await l.boundingBox();
      return { left: x, top: y, right: x + width, bottom: y + height, width, height, x: x + width / 2, y: y + height / 2 };
    }));
    const near = (a, b, by = 1.5) => Math.abs(a - b) <= by;
    const [a, b, n, slide, main] = await places();
    const upright = viewport.height > viewport.width;
    check(`${at}: each is at least 44 pixels`, Math.min(a.width, a.height, b.width, b.height) >= 44, true);
    if (upright) {
      check(`${at}: the up arrow is centred 16 pixels above the slide`, near(a.x, slide.x) && near(slide.top - a.bottom, 16), true);
      check(`${at}: the down arrow is centred 16 pixels below it`, near(b.x, slide.x) && near(b.top - slide.bottom, 16), true);
      check(`${at}: the number is under the down arrow`, near(n.x, b.x) && n.top >= b.bottom && n.top - b.bottom <= 8, true);
      check(`${at}: the slide is as wide as the screen allows`, near(slide.width, viewport.width - 32), true);
    } else {
      check(`${at}: the arrows stand 16 pixels to the right of the slide, the number between them`, near(a.left - slide.right, 16) && near(b.left, a.left) && near(n.x, a.x) && n.top >= a.bottom && b.top >= n.bottom, true);
      check(`${at}: and are centred on its height`, near((a.top + b.bottom) / 2, slide.y), true);
      check(`${at}: the slide is as high as the screen allows`, slide.height >= viewport.height - 52 - 56 - 16 - 32 - 1, true);
    }
    // the canvas starts below the row with the choice of view, 56 pixels high
    check(`${at}: together they are in the middle of the canvas`, near(upright ? (a.top + n.bottom) / 2 : slide.y, (main.top + 56 + main.bottom) / 2, 2) && near(upright ? slide.x : (slide.left + a.right) / 2, main.x, 2), true);
    check(`${at}: all of it is inside the screen`, Math.min(a.top, slide.top) >= main.top + 56 && Math.max(n.bottom, b.bottom, slide.bottom) <= viewport.height && slide.left >= 0 && a.right <= viewport.width, true);
    check(`${at}: read in the order previous, number, next`, await pager(s).evaluate((g) => [...g.children].map((e) => e.getAttribute("aria-label") ?? "number").join()), "Previous slide,number,Next slide");
    if (out) await s.page.screenshot({ path: join(out, `buttons-${name.replaceAll(" ", "-")}.png`) });
    check(`${at}: on the first slide only the next one can be had`, await state(), "1, 0, 1 / 4, false, true");
    await press(up);
    check(`${at}: a press on the grey one changes nothing`, await s.shown(), 1);
    await press(down);
    check(`${at}: next`, await state(), "2, 2, 2 / 4, true, true");
    await s.swipe(-140);
    check(`${at}: a swipe counts too`, await state(), "3, 3, 3 / 4, true, true");
    await press(down);
    check(`${at}: the last slide`, await state(), "4, 4, 4 / 4, true, false");
    await press(down);
    check(`${at}: stays`, await state(), "4, 4, 4 / 4, true, false");
    await down.focus();
    await s.page.keyboard.press("Enter");
    check(`${at}: the keys stay on the grey one`, `${await down.evaluate((b) => b === document.activeElement)}, ${await s.shown()}`, "true, 4");
    const cdp = await s.context.newCDPSession(s.page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 34 } });
    await s.page.waitForTimeout(200);
    check(`${at}: above the bar at the bottom of an iPhone`, Math.max(...(await places()).slice(0, 4).map((p) => p.bottom)) <= viewport.height - 34, true);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
    if (PHONES.some(([n]) => n === name)) {
      const text = await s.slides.getByText("Write to us.").boundingBox();
      await s.page.touchscreen.tap(text.x + 10, text.y + text.height / 2);
      await s.page.keyboard.press("End");
      await s.page.keyboard.type(" Today");
      await press(up);
      await s.page.waitForTimeout(700);
      check(`${at}: a press while a text is being edited`, await state(), "3, 3, 3 / 4, true, true");
      for (const [label, want] of [["Undo", "Write to us."], ["Redo", "Write to us. Today"]]) {
        await s.page.getByRole("button", { name: label, exact: true }).tap();
        await s.page.waitForTimeout(700);
        await s.find();
        check(`${at}: ${label.toLowerCase()} shows its slide`, `${await s.slides.evaluate(() => [...document.querySelectorAll("section.slide")].at(-1).querySelector("p").textContent)} ${await state()}`, `${want} 4, 4, 4 / 4, true, false`);
        await press(up);
        check(`${at}: previous after ${label.toLowerCase()}`, await state(), "3, 3, 3 / 4, true, true");
      }
    }
    await s.context.close();
  }
  const lines = Array.from({ length: 30 }, (_, i) => `- line number ${i + 1} of the long list`).join("\n");
  const row = (cell) => `| ${Array.from({ length: 14 }, (_, i) => cell(i)).join(" | ")} |`;
  const wide = [row((i) => `Column${i}wideword`), row(() => "---"), row((i) => `value${i}xxxxxxxxxx`)].join("\n");
  const long = `## Long\n\n${lines}`;
  const UPRIGHT = [["a slide too wide and too long", [`## Long\n\n${wide}\n\n${lines}`]], ["the list of two slides open", [long, long]]];
  // on its side a longer note leaves less than the 44 pixels of a button
  const SIDEWAYS = [["a slide too long", [long]]];
  const SMALL = [[375, 553, UPRIGHT], [360, 560, UPRIGHT], [320, 568, UPRIGHT], [568, 320, SIDEWAYS], [667, 280, SIDEWAYS]];
  await Promise.all(SMALL.map(async ([width, height, notes]) => { for (const [what, slides] of notes) {
    const viewport = { width, height };
    const s = await studio(viewport, false, `---\ntitle: Phone\nlang: en\ntheme: vault\n---\n${["# One", ...slides].join("\n\n---\n\n")}\n`);
    const at = `note, ${viewport.width}x${viewport.height}, ${what}`;
    await view(s, "Slides");
    const note = s.page.locator(".note-warn");
    await note.waitFor();
    await s.find();
    if (slides.length > 1) await note.getByRole("button").first().tap();
    await s.page.waitForTimeout(200);
    const box = async (l) => { const { x, y, width, height } = await l.boundingBox(); return { x, y, width, height, right: x + width, bottom: y + height }; };
    const [up, down] = await Promise.all(["Previous slide", "Next slide"].map((n) => box(pager(s).getByRole("button", { name: n, exact: true }))));
    const slide = await box(s.page.locator("iframe")), top = (await box(note)).bottom;
    // the slide as it was before there were buttons: 32 pixels free on either side, 16 above and 32 below
    const before = Math.min(viewport.width - 64, (viewport.height - top - 48) * 16 / 9);
    const big = slide.width >= before * 0.98;
    check(`${at}: the slide is as large as without the buttons`, big || `${Math.round(slide.width)} of ${Math.round(before)}`, true);
    const apart = (a, b) => a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y;
    check(`${at}: the buttons are 44 pixels, apart from each other and from the slide`, Math.min(up.width, up.height, down.width, down.height) >= 44 && apart(up, slide) && apart(down, slide) && apart(up, down), true);
    check(`${at}: all of it is between the note and the edge of the screen`, [up, down, slide].every((b) => b.x >= 0 && b.y >= top && b.right <= viewport.width && b.bottom <= viewport.height), true);
    if (out) await s.page.screenshot({ path: join(out, `note-${viewport.width}x${viewport.height}-${what.replaceAll(" ", "-")}.png`) });
    await s.page.touchscreen.tap(down.x + down.width / 2, down.y + down.height / 2);
    await s.page.waitForTimeout(200);
    check(`${at}: a press on the next one turns the slide`, await s.shown(), 2);
    await s.context.close();
  } }));
  {
    const s = await studio(PHONES[0][1]);
    await view(s, "Slides");
    await s.page.waitForTimeout(500);
    await s.find();
    await s.swipe(-140);
    await s.slides.evaluate(() => { window.same = true; });
    await s.page.setViewportSize(PHONES[1][1]);
    await s.page.waitForTimeout(300);
    check("turning the phone: the same slide, not loaded again", `${await s.shown()}, ${await s.slides.evaluate(() => window.same)}`, "2, true");
    await s.context.close();
  }
  {
    const s = await studio({ width: 1280, height: 800 }, true);
    check("computer: the web page has its section list", await s.slides.locator(".wd-nav").isVisible(), true);
    await view(s, "Slides");
    await s.page.waitForTimeout(500);
    check("computer: no slide buttons", await s.page.getByRole("button", { name: /^(Previous|Next) slide$/ }).count(), 0);
    if (out) await s.page.screenshot({ path: join(out, "computer.png") });
    await s.context.close();
  }
} finally {
  await browser.close();
}
if (failed) { console.error(`${failed} failed`); process.exit(1); }
