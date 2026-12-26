// Temporary: what may not change, against the runtime and themes before: every pixel, every byte of the PDF. Where text or a mark of a chart changes its colour, only that does, and nothing moves.  same-ink.mts [theme ...]
import type { Page } from "playwright-core";
import { before, build, check, differ, done, launch, show, THEMES } from "./lib.mts";
import { data } from "./decks.mts";
import { MARKS, meant, meantOnWeb, SLIDES, STILL } from "./ink.mts";
const named = process.argv.slice(2), b = await launch(), strip = (x: Buffer) => x.toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, ""), jobs = (named.length ? named : THEMES).flatMap((t) => [[t, undefined], ...(t === "vault" ? [[t, "#5b1a2e"], [t, "#3b82f6"]] : [])] as [string, string | undefined][]).filter((_, i) => !process.env.JOB || (process.env.JOB === "0" ? i === 0 : i > 0));
const elsewhere = (page: Page, shots: Buffer[], web: boolean): Promise<{ out: number; n: number; where: string }> => {
    // every pixel that is another one belongs to a text, to its underline or mark, or to a box of code
    return page.evaluate(async ({ pair, web, marks }) => { const d = await Promise.all(pair.map(async (x) => { const i = new Image(); i.src = `data:image/png;base64,${x}`; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d")!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height); }));
      const s = web ? document.body : document.querySelector(".slide.wd-active")!, r = document.createRange(), w = document.createTreeWalker(s, 4), rects = [...s.querySelectorAll(`pre,code,${marks}`)].map((e) => e.getBoundingClientRect()); for (let n; (n = w.nextNode()); ) { if (!n.textContent!.trim()) continue; r.selectNodeContents(n); const left = n.parentElement!.closest("li") ? 60 : 4; for (const x of r.getClientRects()) rects.push(new DOMRect(x.x - left, x.y - 6, x.width + left + 4, x.height + 12)); }
      const where: string[] = []; let out = 0, n = 0; for (let i = 0; i < d[0].data.length; i += 4) { if (d[0].data[i] === d[1].data[i] && d[0].data[i + 1] === d[1].data[i + 1] && d[0].data[i + 2] === d[1].data[i + 2]) continue; n++; const x = (i / 4) % d[0].width, y = Math.floor(i / 4 / d[0].width); if (!rects.some((q) => x >= q.left - 2 && x <= q.right + 2 && y >= q.top - 1 && y <= q.bottom + 1)) { out++; if (where.length < 12) where.push(`${x},${y}`); } } return { out, n, where: where.join(" ") }; }, { pair: shots.map((x) => x.toString("base64")), web, marks: MARKS });
};
let want = 0, changed = 0; const is = (name: string, ok: unknown, said?: unknown) => { want++; check(name, ok, said); };
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) {
  const [t, brand] = job, at = `${t}${brand ?? ""}`, open = async (S: typeof SLIDES) => { const html = build(S.map((s) => s.md).join("\n\n---\n\n"), t, "en", data, brand), out = []; for (const h of [before(html), html]) { const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, h, "?mode=present"); await p.addStyleTag({ content: STILL }); out.push(p); } return out; };
  const pages = await open(SLIDES);
  for (const [i, s] of SLIDES.entries()) {
    const shots: Buffer[] = [], boxes: string[] = [];
    for (const p of pages) { await p.evaluate((n) => (window as any).webdeck.go(n), i + 1); await p.waitForTimeout(80); shots.push(await p.screenshot());
      boxes.push(await p.evaluate((marks) => { const r = document.createRange(), s = document.querySelector(".slide.wd-active")!, w = document.createTreeWalker(s, 4), out: number[][] = []; for (let n; (n = w.nextNode()); ) { r.selectNodeContents(n); for (const x of r.getClientRects()) out.push([x.x, x.y, x.width, x.height]); } for (const e of s.querySelectorAll(marks)) { const x = e.getBoundingClientRect(); out.push([x.x, x.y, x.width, x.height]); } return JSON.stringify(out); }, MARKS)); }
    const name = `${at}, ${s.kind} ${s.what}`; is(`${name}: nothing moves`, boxes[0] === boxes[1]);
    if (!meant(t, s)) { is(`${name}: the same`, shots[0].equals(shots[1]), shots[0].equals(shots[1]) ? "" : await differ(pages[0], shots[0], shots[1])); continue; }
    const { out, n, where } = await elsewhere(pages[1], shots, false);
    is(`${name}: only text is another colour`, n > 0 && !out, `${out} of ${n} pixels are elsewhere: ${where}`); changed++;
  }
  for (const width of [1366, 390]) for (const p of pages) { await p.setViewportSize({ width, height: 900 }); await p.evaluate(() => { (window as any).webdeck.setMode("web"); document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); }); await p.waitForTimeout(150); if (p === pages[1]) for (const [i, s] of SLIDES.entries()) { const shots: Buffer[] = []; for (const q of pages) await q.evaluate((n) => document.querySelectorAll(".wd-frame")[n].scrollIntoView({ block: "center", behavior: "instant" }), i); await p.waitForTimeout(90); for (const q of pages) shots.push(await q.screenshot()); if (meantOnWeb(t, s)) { const { out, n, where } = await elsewhere(pages[1], shots, true); is(`${at}, web page ${width} wide, ${s.kind} ${s.what}: only text and marks are another colour`, n > 0 && !out, `${out} of ${n} pixels are elsewhere: ${where}`); changed++; } else is(`${at}, web page ${width} wide, ${s.kind} ${s.what}: the same`, shots[0].equals(shots[1]), shots[0].equals(shots[1]) ? "" : await differ(pages[0], shots[0], shots[1])); } }
  for (const p of pages) await p.close();
  const kept = await open(SLIDES.filter((s) => !meant(t, s))), pdfs: string[] = []; for (const p of kept) { pdfs.push(strip(await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }))); await p.close(); } is(`${at}: the PDF of the other slides, byte by byte`, pdfs[0] === pdfs[1]);
} }));
await b.close(); console.log(`N ${changed} slides changed their colours as meant`); done(want);
