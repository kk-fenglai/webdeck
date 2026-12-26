// Temporary: the notice in the real studio.  studio.mts [chromium|firefox|webkit] <folder build.mjs wrote>
import { readFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { check, done, launch, type Engine } from "./lib.mts";
import { deck, FITS, LONG, table, WIDE } from "./decks.mts";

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

if (!process.env.SHOTS) {
  const T3 = `## 三个系列的价格和交期\n\n${table(12, true)}`;
  const table12 = (zh: boolean) => `## ${zh ? "价格" : "Prices"}\n\n${table(12, zh)}`;
  const checks: (() => Promise<void>)[] = [
    async () => { const p = await open(deck(FITS(true), true)); check("a deck that fits says nothing", (await said(p)) === "", await said(p)); await p.close(); },
    async () => {
      const p = await open(deck([FITS(true)[0], T3], true)), first = await said(p);
      check("one slide: which and from which line", /^第 3 页放不下：放映时从「HX-2\d0 .+」这一行起要往下滚才看得到，PDF 会接到下一页。$/.test(first), first);
      const before = await at(p); await p.waitForTimeout(900);
      check("measuring moves nothing", JSON.stringify(before) === JSON.stringify(await at(p)) && (await frame(p).evaluate(() => (window as any).webdeck.mode)) === "web");
      await note(p).getByRole("button").click(); await p.waitForTimeout(1200);
      check("a press shows the slide", (await at(p)).index === 3 && Math.abs((await at(p)).top) < 3, await at(p));
      await frame(p).evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400);
      await note(p).getByRole("button").click(); await p.waitForTimeout(1200);
      check("and shows it again after scrolling away", (await at(p)).index === 3, await at(p));
      await p.close();
    },
    async () => {
      const p = await open(deck([FITS(true)[0], T3], true)); await said(p);
      await note(p).getByRole("button").click();
      await p.getByRole("button", { name: "高级", exact: true }).click();
      const box = p.getByLabel("第 3 页", { exact: true }); await box.click();
      await box.press("Control+Home"); await p.keyboard.type("## 新 ", { delay: 20 });
      check("typing leaves the caret in the box", await box.evaluate((e) => document.activeElement === e && (e as HTMLTextAreaElement).selectionStart === 5), await box.evaluate((e) => (e as HTMLTextAreaElement).selectionStart));
      await box.fill("## 短了\n\n一行字");
      check("made to fit, the notice goes", (await said(p)) === "", await said(p));
      await p.close();
    },
    async () => {
      const p = await open(deck([FITS(true)[0], T3], true)); await said(p);
      // typed into the page itself: measured once the typing has stopped, and the caret stays
      await note(p).getByRole("button").click(); await p.waitForTimeout(1200);
      await frame(p).evaluate(() => { const w = (window as any).webdeck, u = w.unfit; (window as any).asked = 0; w.unfit = () => { (window as any).asked++; return u(); }; });
      await frame(p).locator("#slide-3 h2").click(); await p.keyboard.press("End");
      const y = (await at(p)).y;
      for (const c of "abcdefghij") { await p.keyboard.type(c); await p.waitForTimeout(120); }
      check("nothing is measured while typing", (await frame(p).evaluate(() => (window as any).asked)) === 0, await frame(p).evaluate(() => (window as any).asked));
      await p.waitForTimeout(1600);
      check("measured once after it", (await frame(p).evaluate(() => (window as any).asked)) === 1, await frame(p).evaluate(() => (window as any).asked));
      await p.keyboard.type("k");
      check("and the caret and the page stay where they were", (await frame(p).locator("#slide-3 h2").innerText()).endsWith("abcdefghijk") && (await at(p)).y === y, [await frame(p).locator("#slide-3 h2").innerText(), y, await at(p)]);
      await p.close();
    },
    async () => {
      const p = await open(deck([T3, LONG[7][1](true), WIDE(true), LONG[8][1](true)], true)), all = await said(p);
      check("several slides: how many", all === "有 4 页放不下。点一下看是哪几页。", all);
      await note(p).getByRole("button").focus(); await p.keyboard.press("Enter");
      const lines = await note(p).locator("li").allInnerTexts();
      check("opened with the keyboard, a sentence for each", lines.length === 4 && /^第 3 页放不下：放映时从图片起/.test(lines[1]) && /^第 4 页太宽：放映时和 PDF 里，「const quote/.test(lines[2]) && /^第 5 页太宽，也太长：放映时「const quote.+从「第 \d+ 条/.test(lines[3]), lines);
      // a list that scrolls is a stop of its own in Firefox
      const stops: string[] = []; while (stops.length < 4 && !stops.at(-1)?.startsWith("BUTTON 第 3 页")) { await p.keyboard.press("Tab"); stops.push(await p.evaluate(() => { const e = document.activeElement!; return `${e.tagName} ${e.textContent!.slice(0, 5)} ${e.scrollHeight > e.clientHeight ? "scrolls" : ""}`; })); }
      console.log("stops of Tab:", stops.join(" | "));
      await p.keyboard.press("Enter"); await p.waitForTimeout(1200);
      check("and pressed with the keyboard, it leads there", (await at(p)).index === 3, await at(p));
      await p.close();
    },
    async () => {
      const p = await open(deck([`<!-- .class: split -->\n\n## 双栏\n\n### 左\n\n![](http://pic/2400x200)\n\n${WIDE(true).split("\n\n")[2]}\n\n### 右\n\n- 一`], true)), s = await said(p);
      check("a picture beside a long line of code in one column: the notice names the code", /^第 2 页太宽：放映时和 PDF 里，「const quote = await/.test(s), s); await p.close();
    },
    async () => { const p = await open(deck([T3], true), { level: "view" }); check("who may only look is told nothing", (await said(p)) === ""); await p.close(); },
    async () => {
      const p = await open(deck([T3], true), { size: "phone" }), s = await said(p), b = await note(p).boundingBox();
      check("on a phone it is there, within the screen", /^第 2 页放不下/.test(s) && !!b && b.x >= 0 && b.x + b.width <= 390, [s, b]);
      await note(p).getByRole("button").click(); await p.waitForTimeout(1200);
      check("on a phone a press shows the slide", (await at(p)).index === 2, await at(p)); await p.close();
    },
    ...(["desktop", "phone"] as const).flatMap((size) => (["zh", "en"] as const).map((lang) => async () => {
      const zh = lang === "zh", p = await open(deck([table12(zh)], zh), { size, lang, continued: "3,5" }); await exportPdf(p, zh);
      const words = await pdfNote(p).innerText(), b = (await pdfNote(p).boundingBox())!, close = pdfNote(p).getByRole("button");
      const right = words.startsWith(zh ? "PDF 已导出。第 3、5 页放不下，接着印到了下一页。" : "PDF exported. Slides 3 and 5 did not fit and continue on the next page.") && b.x >= 0 && b.x + b.width <= SIZES[size].width;
      await close.click(); check(`${size} ${lang}: after the export the slides are named, and it can be closed`, right && !(await pdfNote(p).count()), [words, b]); await p.close();
    })),
    // what can be pressed is 40px high, its arrow stands beside the words, and the list leaves room for the slide
    ...(["desktop", "phone", "narrow"] as const).flatMap((size) => (["zh", "en"] as const).map((lang) => async () => {
      const zh = lang === "zh", p = await open(deck([table12(zh), LONG[7][1](zh), WIDE(zh), LONG[8][1](zh), WIDE(zh), table12(zh)], zh), { size, lang }); await said(p);
      const head = note(p).getByRole("button").first(), look = () => note(p).evaluate((n) => ({
        rows: [...n.querySelectorAll("button")].filter((b) => b.offsetHeight).map((b) => { const r = b.getBoundingClientRect(), i = b.querySelector("svg")!.getBoundingClientRect(), w = document.createRange(); w.selectNodeContents(b.querySelector("span") ?? b); const t = w.getBoundingClientRect(); return { high: r.height, words: t.height, arrow: i.width === 16 && i.height === 16 && i.left >= t.right && i.right <= r.right + 0.5 && i.top >= r.top && i.bottom <= r.bottom }; }),
        list: n.querySelector("ul")!.clientHeight, all: n.querySelector("ul")!.scrollHeight, slide: document.querySelector("iframe")!.getBoundingClientRect().height,
      }));
      const closed = await look(); await head.click(); await p.waitForTimeout(300); const opened = await look();
      const heights = opened.rows.slice(1).map((r) => r.high), at = `${size} ${lang}`;
      console.log(`${at}: rows ${opened.rows.map((r) => r.high).join(" ")}; list ${opened.list} of ${opened.all}; slide ${closed.slide} -> ${opened.slide}`);
      check(`${at}: every row is at least 40px high, with its arrow whole beside the words`, closed.rows.length === 1 && opened.rows.length === 7 && [...closed.rows, ...opened.rows].every((r) => r.high >= 40 && r.high >= r.words && r.arrow), opened.rows);
      check(`${at}: two sentences are whole (in English on 320px one and a half), there is more, and the slide is still there`, heights[0] + heights[1] * (at === "narrow en" ? 0.5 : 1) <= opened.list && opened.list < opened.all && opened.slide >= 120, opened);
      await p.close();
    })),
  ];
  await Promise.all([0, 1].map(async () => { for (let c; (c = checks.shift()); ) await c(); }));
  await browser.close();
  done(33);
}
