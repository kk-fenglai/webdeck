// Temporary: public pages printed with and without "Background graphics", and what their paper looks like.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Frame, Page } from "playwright-core";
import { slidesReader, slidesReaderCsp } from "../../apps/web/lib/slides/frame.ts";
import { slidesPrivacyNote } from "../../apps/web/lib/privacy-note.ts";
import { build } from "./lib.mts";
import { data } from "./decks.mts";

/** The one line under trial. */
export const EXACT = "<style>html{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style>";
export type Where = "none" | "slides" | "around";
/** What /p/<slug> answers with, but for the visit counter: the stored page inside the page around it. */
export const publicPage = (md: string, theme: string, where: Where = "none", line = EXACT) =>
  slidesReader({ html: where === "slides" ? build(md, theme, "en", data).replace("<head>", () => `<head>${line}`) : build(md, theme, "en", data), lang: "en", title: "x", langs: ["en"], end: slidesPrivacyNote({ lang: "en", email: false }), head: where === "around" ? line : "" });
export async function open(b: Pick<Browser, "newPage">, html: string, query = ""): Promise<{ page: Page; slides: Frame }> {
  const page = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  await page.addInitScript("window.__name = (f) => f");
  await page.route("**/*", (r) => (r.request().url().startsWith("http://deck/") ? r.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": slidesReaderCsp }, body: html }) : process.env.FONTS && /(^|\.)(googleapis|gstatic)\.com$/.test(new URL(r.request().url()).hostname) ? r.continue() : r.abort()));
  await page.goto(`http://deck/${query}`);
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"));
  return { page, slides: page.frames()[1] };
}
export const paper = (page: Page, printBackground: boolean) => page.pdf({ width: "1280px", height: "720px", preferCSSPageSize: true, printBackground });

export type Sheet = { w: number; h: number; px: Uint8Array };
/** Every sheet as pixels, twice as many as CSS has. */
export function sheets(pdf: Uint8Array, name: string, dpi = 192): Sheet[] {
  const dir = mkdtempSync("/tmp/pb-"), file = join(dir, `${name}.pdf`); writeFileSync(file, pdf);
  execFileSync("pdftoppm", ["-r", String(dpi), file, join(dir, "s")]);
  return readdirSync(dir).filter((f) => f.endsWith(".ppm")).sort().map((f) => { const b = readFileSync(join(dir, f)), m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1"))!; return { w: +m[1], h: +m[2], px: b.subarray(m[0].length) }; });
}
const f = (v: number) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const L = (c: number) => 0.2126 * f(c >> 16) + 0.7152 * f((c >> 8) & 255) + 0.0722 * f(c & 255);
const ratio = (a: number, b: number) => { const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export type Box = { slide: number; name: string; x: number; y: number; w: number; h: number; mark?: [number, number] };
/** Most of the box is what is behind the text; the text is what stands out most from it, with enough pixels to be no accident. */
export function contrast(s: Sheet, b: Box): number {
  const at = (x: number, y: number) => { const i = (Math.min(s.h - 1, Math.max(0, y)) * s.w + Math.min(s.w - 1, Math.max(0, x))) * 3; return (s.px[i] << 16) | (s.px[i + 1] << 8) | s.px[i + 2]; };
  if (b.mark) return ratio(at(Math.round(b.mark[0] * 2), Math.round(b.mark[1] * 2)), at(Math.round(b.x * 2), Math.round(b.mark[1] * 2)));
  const count = new Map<number, number>();
  for (let y = Math.floor(b.y * 2); y < (b.y + b.h) * 2; y++) for (let x = Math.floor(b.x * 2); x < (b.x + b.w) * 2; x++) { const c = at(x, y); count.set(c, (count.get(c) ?? 0) + 1); }
  const bg = [...count].reduce((a, x) => (x[1] > a[1] ? x : a))[0]; let m = 0;
  for (const [r, n] of [...count].map(([c, n]) => [ratio(c, bg), n]).sort((a, x) => x[0] - a[0])) { m += n; if (m >= 6) return r; }
  return 1;
}
/** Where every text and every mark of a chart is on its sheet. */
export const boxes = (slides: Frame): Promise<Box[]> => slides.evaluate(() => {
  const out: Box[] = [];
  document.querySelectorAll<HTMLElement>(".slide").forEach((s, slide) => { const o = s.getBoundingClientRect(), w = document.createTreeWalker(s, 4), r = document.createRange();
    for (let n; (n = w.nextNode()); ) { const e = n.parentElement!; if (!n.textContent!.trim() || e.closest(".notes,.wd-more,.wd-swipe,title") || e.matches("tspan[style*='--wd-chart-']")) continue; r.selectNodeContents(n); const q = r.getClientRects()[0]; if (!q || q.width < 2) continue;
      out.push({ slide, name: `${e.closest("svg") ? "chart text" : e.className && typeof e.className === "string" ? e.className.split(" ")[0] : e.tagName.toLowerCase()} "${n.textContent!.trim().slice(0, 14).replace(/\n/g, " ")}"`, x: q.x - o.x, y: q.y - o.y, w: q.width, h: q.height }); }
    for (const e of s.querySelectorAll<SVGGraphicsElement>(".wd-chart svg :is(rect,circle)[style*='--wd-chart-']")) { const q = e.getClientRects()[0]; if (!q) continue; const v = e.closest("svg")!.getBoundingClientRect();
      out.push({ slide, name: `chart ${e.tagName} in colour ${/--wd-chart-(\d)/.exec(e.getAttribute("style")!)![1]}`, x: v.left - o.x - 6, y: 0, w: 0, h: 0, mark: [q.x + q.width / 2 - o.x, q.y + q.height / 2 - o.y] }); } });
  return out; });
/** The share of the paper that is covered with ink. */
export const ink = (s: Sheet[]) => { let sum = 0, n = 0; for (const { px } of s) { for (let i = 0; i < px.length; i += 7) sum += 255 - px[i]; n += Math.ceil(px.length / 7) * 255; } return (100 * sum) / n; };
/** How many pixels differ by more than `by`. */
export function differ(a: Sheet[], b: Sheet[], by = 0): string { if (a.length !== b.length) return `${a.length} and ${b.length} sheets`; let n = 0, all = 0, most = 0; a.forEach((s, k) => { if (s.px.length !== b[k].px.length) { n = NaN; return; } all += s.px.length / 3; for (let i = 0; i < s.px.length; i += 3) { const d = Math.max(Math.abs(s.px[i] - b[k].px[i]), Math.abs(s.px[i + 1] - b[k].px[i + 1]), Math.abs(s.px[i + 2] - b[k].px[i + 2])); if (d > by) n++; if (d > most) most = d; } }); return n ? `${n} of ${all} pixels differ, by up to ${most}` : "the same"; }
