// Temporary: the notice in the real studio.  studio.mts [chromium|firefox|webkit] <folder build.mjs wrote>
import { readFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { launch, type Engine } from "./lib.mts";

const [engine, built] = process.argv.slice(2);
const files: Record<string, [string, Buffer]> = { "/studio.js": ["text/javascript; charset=utf-8", readFileSync(`${built}/studio.js`)], "/studio.css": ["text/css; charset=utf-8", readFileSync(`${built}/studio.css`)] };
const HTML = (d: object) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400..700"><style>:root{--font-inter:Inter}</style><link rel="stylesheet" href="/studio.css"></head><body><div id="root"></div><script>window.DECK=${JSON.stringify(d).replace(/</g, "\\u003c")}</script><script src="/studio.js"></script></body></html>`;
const browser = await launch(engine as Engine);
const SIZES = { desktop: { width: 1366, height: 900 }, phone: { width: 390, height: 844 }, narrow: { width: 320, height: 568 } };
async function open(md: string, { lang = "zh", theme = "light", size = "desktop" as keyof typeof SIZES, level = "manage", continued = "", touch = false } = {}) {
  const page = await browser.newPage({ viewport: SIZES[size], hasTouch: touch });
  await page.addInitScript("window.__name = (f) => f"); // tsx names the functions it compiles with a helper that a page does not have
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url()), file = files[u.pathname], pic = /^\/(\d+)x(\d+)$/.exec(u.pathname);
    if (u.hostname === "pic" && pic) return r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="${pic[1]}" height="${pic[2]}"><rect width="100%" height="100%" fill="#7fb3d5"/></svg>` });
    if (u.hostname === "studio" && file) return r.fulfill({ contentType: file[0], body: file[1] });
    if (u.hostname === "studio" && u.pathname === "/") return r.fulfill({ contentType: "text/html; charset=utf-8", body: HTML({ md, theme, lang, level }) });
    if (u.pathname.endsWith("/pdf")) return r.fulfill({ contentType: "application/pdf", body: "%PDF-1.4", headers: { "x-continued-slides": continued } });
    if (u.pathname.startsWith("/api/")) return r.fulfill({ json: { state: "free", versionId: null } });
    return process.env.FONTS && /(^|\.)(googleapis|gstatic)\.com$/.test(u.hostname) ? r.continue() : r.abort();
  });
  page.setDefaultTimeout(8000);
  await page.goto("http://studio/");
  await page.waitForFunction(() => (document.querySelector("iframe")?.contentWindow as any)?.webdeck);
  return page;
}
const note = (page: Page) => page.locator('[role="status"].note-warn');
const said = async (page: Page) => { await page.waitForTimeout(1600); return (await note(page).count()) ? (await note(page).innerText()).trim() : ""; };
const frame = (page: Page) => page.frames().find((f) => f !== page.mainFrame())!;
const at = (page: Page) => frame(page).evaluate(() => ({ index: (window as any).webdeck.index, y: Math.round(scrollY), top: Math.round(document.getElementById(`slide-${(window as any).webdeck.index}`)?.getBoundingClientRect().top ?? 0) }));
/** Exports the PDF from the menu; what is said after it. */
const pdfNote = (page: Page) => page.locator('p[role="status"]').filter({ hasText: /^PDF (已导出|exported)/ });
async function exportPdf(page: Page, zh: boolean) {
  await page.getByRole("button", { name: zh ? "更多" : "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /PDF/ }).click();
  await pdfNote(page).waitFor();
}
/** Waits until the studio's slide view really shows slide `n`: the only active one, opaque and visible. Never longer than 3 seconds; then it says what is wrong. */
async function shown(page: Page, n: number) {
  const got = await frame(page).evaluate(async (n) => {
    const now = () => { const all = [...document.querySelectorAll(".slide.wd-active")], css = all[0] && getComputedStyle(all[0]); return { active: all.length, slide: (window as any).webdeck.index, is: [...document.querySelectorAll(".slide:not(.wd-page)")].indexOf(all[0]) + 1, opacity: css?.opacity, visibility: css?.visibility }; };
    const good = (s: ReturnType<typeof now>) => s.active === 1 && s.slide === n && s.is === n && s.opacity === "1" && s.visibility === "visible", from = performance.now();
    while (!good(now()) && performance.now() - from < 3000) await new Promise((r) => setTimeout(r, 8));
    return { good: good(now()), ...now() };
  }, n);
  if (!got.good) throw new Error(`slide ${n} is not shown after 3 seconds: ${JSON.stringify(got)}`);
}
export { shown, exportPdf, pdfNote, open, note, said, frame, at, browser, SIZES };

