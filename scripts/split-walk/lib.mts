// Temporary: a browser and built decks for the walk of fix/slide-fit. CHROME names a Chromium of this machine.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Browser, Page } from "playwright-core";
import { buildDeck, type DeckData } from "../../packages/deck/src/index.ts";
import { themeCss } from "../../packages/deck/src/theme-css.ts";

export type Engine = "chromium" | "firefox" | "webkit";
const web = createRequire(new URL("../../apps/web/package.json", import.meta.url));
export const launch = (engine: Engine = "chromium"): Promise<Browser> =>
  web("playwright-core")[engine].launch(engine === "chromium" && process.env.CHROME ? { executablePath: process.env.CHROME }
    // it offers what was typed before in a box of its own over the page
    : engine === "firefox" ? { firefoxUserPrefs: { "browser.formfill.enable": false } } : {});
export const THEMES: string[] = JSON.parse(readFileSync(new URL("../../themes/index.json", import.meta.url), "utf8")).themes.map((t: { slug: string }) => t.slug);

const picture = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#7fb3d5"/><rect x="6" y="6" width="${w - 12}" height="${h - 12}" fill="none" stroke="#c0392b" stroke-width="12"/></svg>`;
/** Shows `html` as a page of its own. Pictures are at http://pic/<width>x<height>; web fonts only with FONTS=1. */
export async function show(page: Page, html: string, query = "") {
  await page.addInitScript("window.__name = (f) => f"); // tsx names the functions it compiles with a helper that a page does not have
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url()), size = /^\/(\d+)x(\d+)$/.exec(u.pathname);
    if (u.hostname === "pic" && size) return r.fulfill({ contentType: "image/svg+xml", body: picture(+size[1], +size[2]) });
    if (u.hostname === "deck") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return process.env.FONTS && /(^|\.)(googleapis|gstatic)\.com$/.test(u.hostname) ? r.continue() : r.abort();
  });
  await page.goto(`http://deck/${query}`);
  await page.evaluate(() => document.fonts.ready.then(() => {}));
}
export const BEFORE = process.env.BEFORE || "42b405d";
/** The builder, the runtime and the themes as they were at that commit, checked out beside this one. */
const there = `/tmp/before-${BEFORE}`, repo = new URL("../..", import.meta.url).pathname;
if (!existsSync(`${there}/ready`)) {
  execFileSync("git", ["-C", repo, "worktree", "add", "--detach", "--force", there, BEFORE], { stdio: "ignore" });
  symlinkSync(`${repo}node_modules`, `${there}/node_modules`); writeFileSync(`${there}/ready`, "");
}
const old = { ...(await import(`${there}/packages/deck/src/index.ts`)), ...(await import(`${there}/packages/deck/src/theme-css.ts`)) } as { buildDeck: typeof buildDeck; themeCss: typeof themeCss };
const made = new Map<string, () => string>();
export const build = (md: string, theme: string, lang = "zh-CN", data?: DeckData, primary?: string) => {
  const by = (b: typeof buildDeck, css: typeof themeCss) => b(md, { for: "readers", brand: { primary }, meta: { theme, lang, title: "x" }, data, themeCss: css }).html, html = by(buildDeck, themeCss);
  made.set(html, () => by(old.buildDeck, old.themeCss)); return html;
};
/** The same page as the commit BEFORE names makes it. */
export const before = (html: string) => { const make = made.get(html); if (!make) throw new Error("this page was not built here"); return make(); };
let failed = 0, passed = 0;
export function check(name: string, ok: unknown, said: unknown = "") {
  if (ok) passed++; else { failed++; console.log(`✗ ${name}  ${typeof said === "string" ? said : JSON.stringify(said)}`); }
}
export function done(expected: number) {
  console.log(`${passed + failed} of ${expected} checks run, ${passed} passed, ${failed} failed`);
  process.exit(failed || passed + failed !== expected ? 1 : 0);
}

/** A picture of the page once two in a row are the same: fading in takes longer on a busy machine. */
export async function still(page: Page): Promise<Buffer> {
  // the first page of WebKit on a fresh machine stands still for almost two seconds, in the middle of the fade, whatever the runtime is (run 51894669372)
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".slide.wd-active")!).opacity === "1");
  // when "2 / 4" becomes "3 / 4" the browser paints part of it again, and a pixel at a digit depends on what was painted before: paint it afresh
  for (const v of ["hidden", ""]) { await page.evaluate((v) => { document.querySelector<HTMLElement>(".wd-counter")!.style.visibility = v; }, v); await page.waitForTimeout(50); }
  let last = await page.screenshot();
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(60); const now = await page.screenshot(); if (now.equals(last)) return now; last = now; }
  return last;
}
/** Where two pictures differ and by how much, for whoever reads the log. */
export const differ = (page: Page, a: Buffer, b: Buffer) => page.evaluate(async (pair) => {
  const d = await Promise.all(pair.map(async (x) => { const i = new Image(); i.src = `data:image/png;base64,${x}`; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d")!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height); }));
  let n = 0, most = 0, x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0; const w = d[0].width;
  for (let i = 0; i < d[0].data.length; i++) { const by = Math.abs(d[0].data[i] - d[1].data[i]); if (by) { n++; most = Math.max(most, by); const x = (i >> 2) % w, y = Math.floor((i >> 2) / w); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
  return `${n} values by up to ${most}, x ${x0}-${x1}, y ${y0}-${y1}`;
}, [a.toString("base64"), b.toString("base64")]);

/** Which of the pictures `shoot` takes of the page before and of the page now are never the same, taken up to five times each. What has
 * really changed is different every time. */
export async function changed(shoot: (old: boolean) => Promise<Buffer[]>, blank: () => Promise<Page>): Promise<string> {
  const old: Buffer[][] = [], now: Buffer[][] = [];
  for (let round = 0; ; round++) {
    old.push(await shoot(true)); now.push(await shoot(false));
    const left = old[0].findIndex((_, i) => !old.some((o) => now.some((n) => o[i].equals(n[i]))));
    if (left < 0) { if (round) console.log(`  the same in round ${round + 1}`); return ""; }
    if (round < 4) continue;
    const p = await blank(), said = `picture ${left + 1} of ${old[0].length}: ${await differ(p, old[4][left], now[4][left])}`; await p.close(); return said;
  }
}
