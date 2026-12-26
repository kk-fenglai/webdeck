// Temporary: a browser and built decks for the walk of fix/slide-fit. CHROME names a Chromium of this machine.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Browser, Page } from "playwright-core";
import { buildDeck, RUNTIME_CSS, RUNTIME_JS, type DeckData } from "../../packages/deck/src/index.ts";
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
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url()), size = /^\/(\d+)x(\d+)$/.exec(u.pathname);
    if (u.hostname === "pic" && size) return r.fulfill({ contentType: "image/svg+xml", body: picture(+size[1], +size[2]) });
    if (u.hostname === "deck") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return process.env.FONTS && /(^|\.)(googleapis|gstatic)\.com$/.test(u.hostname) ? r.continue() : r.abort();
  });
  await page.goto(`http://deck/${query}`);
  await page.evaluate(() => document.fonts.ready.then(() => {}));
}
export const build = (md: string, theme: string, lang = "zh-CN", data?: DeckData) =>
  buildDeck(md, { for: "readers", meta: { theme, lang, title: "x" }, data, themeCss }).html;

/** The same page with the runtime as it was at the commit BEFORE names. */
export const BEFORE = process.env.BEFORE || "466b1d0";
const git = (path: string) => execFileSync("git", ["show", `${BEFORE}:${path}`], { encoding: "utf8", maxBuffer: 1 << 25 });
export const before = (html: string) => {
  if (!html.includes(RUNTIME_JS) || !html.includes(RUNTIME_CSS)) throw new Error("the runtime is not in the page as built");
  return html.replace(RUNTIME_JS, () => git("runtime/webdeck.js")).replace(RUNTIME_CSS, () => git("runtime/webdeck.css"));
};
let failed = 0, passed = 0;
export function check(name: string, ok: unknown, said: unknown = "") {
  if (ok) passed++; else { failed++; console.log(`✗ ${name}  ${typeof said === "string" ? said : JSON.stringify(said)}`); }
}
export function done(expected: number) {
  console.log(`${passed + failed} of ${expected} checks run, ${passed} passed, ${failed} failed`);
  process.exit(failed || passed + failed !== expected ? 1 : 0);
}
