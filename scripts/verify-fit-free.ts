// Part of verify-fit.ts: a free page on paper. Every line of these pages has a mark, w0; w1; and so on. All of them have to be on
// the paper, once and in order: a line that is cut in two stands on both sheets, and one that is lost on none.
import type { Browser, Page } from "playwright-core";
import { getDocumentProxy } from "unpdf";
import { frameWrapper, pageDocument, pageHeaders, wrapperCsp } from "../apps/web/lib/pages/frame.ts";
import { pagePrivacyNote } from "../apps/web/lib/privacy-note.ts";

type Case = { html: string; sheets?: number; size?: [number, number]; /** The margin of its sheets; 36 unless the page says so. */ margin?: number; /** Before it is printed, in the page. */ first?: string; says?: string[]; never?: string[]; columns?: true; /** Lines that stand on one sheet. */ together?: number[][] };
const O = "http://deck";
let n = 0;
const mark = () => `w${n++};`;
const p = (words = 12) => `<p>${mark()} ${"ordered goods leave the factory in time ".repeat(Math.ceil(words / 7)).split(" ").slice(0, words).join(" ")}</p>`;
/** A paragraph over many lines, with marks all through it. */
const text = (lines: number) => `<p>${Array.from({ length: lines }, () => `${mark()} is one more thing that both sides have agreed on in this offer, and it is <b>binding</b>`).join(" ")}</p>`;
const ps = (count: number) => Array.from({ length: count }, () => p()).join("");
const picture = (h: number) => `<p><svg width="400" height="${h}"><rect width="400" height="${h}" fill="#7fb3d5"/>${Array.from({ length: Math.floor(h / 10) }, (_, i) => `<text x="${(i % 6) * 60}" y="${i * 10 + 9}" font-size="9">${mark()}</text>`).join("")}</svg></p>`;
const part = (inner: string, css = "") => `<section style="padding:32px 48px;${css}"><h2>${mark()} Part</h2>${inner}</section>`;
const page = (css: string, body: string, doctype = "<!doctype html>") => `${doctype}<html lang="en"><head><meta charset="utf-8"><title>x</title><style>*{box-sizing:border-box}body{margin:0;font:18px/1.6 sans-serif}${css}</style></head><body>${body}</body></html>`;
const rows = (each: number, times: number) => Array.from({ length: times }, (_, i) => Array.from({ length: each }, (_, k) => i * each + k));
const make = (f: () => Case): Case => { n = 0; return f(); };

/** What people and models write, and what is pasted in. */
export const FREE: Record<string, Case> = {
  "a short page": make(() => ({ html: page("", part(ps(3))), sheets: 1 })),
  "a long page": make(() => ({ html: page("", [part(ps(9), "background:#10243e;color:#fff"), part(text(30)), part(ps(4) + picture(420) + ps(5), "background:#f5d76e"), part(`<ul>${Array.from({ length: 30 }, () => `<li>${mark()} point</li>`).join("")}</ul>`), part(`<table>${Array.from({ length: 30 }, () => `<tr><td>${mark()}</td><td>US$1.20</td></tr>`).join("")}</table>`)].join("")), together: [[9, 0], [40, 10]] })),
  "cards side by side": make(() => ({ html: page(".g{display:grid;grid-template-columns:1fr 1fr;gap:16px}.c{border:1px solid #888;padding:16px}.f{display:flex;gap:16px;align-items:center}.f>*{flex:1}", part(`<div class="g">${Array.from({ length: 14 }, () => `<div class="c">${ps(2)}</div>`).join("")}</div>`) + part(`<div class="f"><div>${ps(9)}</div><div>${ps(20)}</div></div>`)), columns: true, together: [...rows(4, 7), [58, 29, 38]] })),
  "as high as the window": make(() => ({ html: page(".s{min-height:100vh;display:flex;flex-direction:column;justify-content:center}.h{height:100vh}@media (min-height:3000px){p{display:none}}", Array.from({ length: 4 }, (_, i) => `<div class="${i % 2 ? "s" : "h"}">${ps(3)}</div>`).join("")), sheets: 4, together: rows(3, 4) })),
  "as high by chance": make(() => ({ html: page("", `${ps(14)}<div style="height:1000px">${ps(3)}</div>`), sheets: 1 })),
  "columns as in a newspaper": make(() => ({ html: page("div{columns:3}", `<div>${Array.from({ length: 150 }, () => p(8)).join("")}</div>${ps(5)}<div>${Array.from({ length: 18 }, () => p(8)).join("")}</div>`), columns: true, together: [Array.from({ length: 18 }, (_, i) => 155 + i)] })),
  "seven hundred paragraphs": make(() => ({ html: page("", ps(700)) })),
  "scrolls inside": make(() => ({ html: page("html,body{height:100%;overflow:hidden}.app{height:100vh;display:flex;flex-direction:column}main{flex:1;min-height:0;overflow-y:auto}", `<div class="app"><header>${p(3)}</header><main>${ps(60)}</main></div>`) })),
  "bars that stay": make(() => ({ html: page("nav{position:fixed;top:0;left:0;right:0;background:#eee}.side{position:sticky;top:0}main{padding-top:60px}.cta{position:fixed;top:50%;left:0;right:0;background:#222;color:#fff}.menu{position:fixed;inset:0;transform:translateX(-100%)}.bg{position:fixed;inset:0;background:#e8f5ee;z-index:-1}", `<div class="bg"></div><nav>${mark()} Acme</nav><div class="menu">hidden menu</div><main><h2 class="side">${mark()} Offer</h2>${ps(40)}</main><div class="cta">${mark()} Order now</div>`), never: ["hidden menu"] })),
  "comes in as one scrolls": make(() => ({ html: page(".r{opacity:0;transform:translateY(40px);transition:.6s}.r.in{opacity:1;transform:none}@keyframes up{from{opacity:0}to{opacity:1}}.a{animation:up 1s 2s both}", Array.from({ length: 8 }, (_, i) => `<div class="${i % 2 ? "r" : "a"}">${part(ps(4))}</div>`).join("") + `<script>var o=new IntersectionObserver(function(l){l.forEach(function(e){if(e.isIntersecting)e.target.classList.add("in")})});document.querySelectorAll(".r").forEach(function(e){o.observe(e)})</script>`) })),
  "print styles of its own": make(() => ({ html: page(".only{display:none}@media screen{main{background:#10243e;color:#fff}}@media print{nav{display:none}.only{display:block}.new{break-before:page}}", `<nav>menu of the site</nav><main>${ps(3)}<p class="only">${mark()} for paper only</p><div class="new">${ps(3)}</div></main>`), sheets: 2, never: ["menu of the site"] })),
  "@page of its own": make(() => ({ html: page("@page{size:A4 landscape;margin:0}.sheet{width:297mm;height:210mm;padding:15mm;break-after:page}", Array.from({ length: 3 }, () => `<div class="sheet">${ps(5)}</div>`).join("")), sheets: 3, size: [1124, 796], margin: 0 })),
  "wider than paper": make(() => ({ html: page("body{min-width:1200px}.t{overflow-x:auto;width:600px}.t table{width:1400px}pre{overflow-x:auto}", `${part(`<div class="t"><table><tr>${Array.from({ length: 8 }, () => `<td>${mark()} cell</td>`).join("")}</tr></table></div><pre>${Array.from({ length: 12 }, () => `${mark()} ${"code ".repeat(12)}`).join(" ")}</pre>`)}${ps(30)}`) })),
  "a table of 4000 pixels": make(() => ({ html: page("table{width:4000px;table-layout:fixed}", `<table>${Array.from({ length: 3 }, () => `<tr>${Array.from({ length: 20 }, () => `<td>${mark()}</td>`).join("")}</tr>`).join("")}</table>`), sheets: 1 })),
  "a table of 8000 pixels, over sheets": make(() => ({ html: page("table{width:8000px;table-layout:fixed}td{height:300px;font-size:40px}", `<table>${Array.from({ length: 60 }, () => `<tr>${Array.from({ length: 12 }, () => `<td>${mark()}</td>`).join("")}</tr>`).join("")}</table>`), columns: true })),
  "a wide table that scrolls": make(() => ({ html: page("div{overflow-x:auto}table{width:6000px;table-layout:fixed}", `${ps(3)}<div><table><tr>${Array.from({ length: 30 }, () => `<td>${mark()}</td>`).join("")}</tr></table></div>${ps(3)}`) })),
  "a picture higher than paper": make(() => ({ html: page("", part(picture(1600)) + part(ps(3))) })),
  "no doctype": make(() => ({ html: page("body{height:100%}", ps(50), "") })),
  "questions": make(() => ({ html: page("", part(ps(20)) + Array.from({ length: 6 }, (_, i) => `<fieldset data-wd-question="q${i}"><legend>${mark()} Which size?</legend>${["a", "b", "c"].map((v) => `<label><input type="radio" name="q${i}" value="${v}"> ${v}</label><br>`).join("")}</fieldset>`).join("") + `<p><input id="note" size="30"></p><p id="later"></p>`),
    first: `document.getElementById("note").value="typed by the reader";document.getElementById("later").textContent="opened by a click";document.getElementById("note").dispatchEvent(new Event("input",{bubbles:true}));dispatchEvent(new Event("blur"))`, says: ["typed by the reader", "opened by a click"] })),
};

export async function openFree(browser: Pick<Browser, "newPage">, html: string, view: { width: number; height: number } | null = { width: 1280, height: 720 }, doc = pageDocument(html, () => null, { badges: false }), around = frameWrapper({ title: "x", lang: "en", src: `${O}/doc`, answersUrl: "/a", note: pagePrivacyNote({ lang: "en", email: false }) }), path = "/"): Promise<Page> {
  const page = await browser.newPage({ viewport: view });
  await page.route("**/*", (r) => { const u = r.request().url(); const n = /\/picture\/(\d+)$/.exec(u)?.[1]; if (n) return r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#7fb3d5"/><text x="20" y="100" font-size="30">seen${n};</text></svg>` }); return u === `${O}/doc` ? r.fulfill({ headers: pageHeaders(O), body: doc }) : u === O + path.replace(/#.*/, "") ? r.fulfill({ headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": wrapperCsp(O) }, body: around }) : r.abort(); });
  await page.goto(O + path);
  return page;
}
/** Until the page around has been told that the paper is whole, or not in time. */
export const told = (page: Page, timeout = 9000) => page.waitForFunction(() => [...document.head.querySelectorAll("style")].some((s) => /^@page.*#wd-unfinished\{display:none\}/.test(s.textContent!)), null, { timeout }).then(() => true, () => false);
/** Changes the page as a reader does, and waits for the new copy. */
export async function again(page: Page, change: string) {
  await page.frames()[1].evaluate(change); await page.waitForTimeout(50); await told(page);
}

type Paper = { texts: string[]; /** What an edge goes through. */ cut: string[]; size: [number, number] };
/** What can be read on each sheet, from top to bottom and without its spaces. A file also has what is written past the edge, and what lies under the white margins. */
export async function sheetsOf(pdf: Uint8Array, { margin = 36, size: [, tall] = [792, 1120] }: Partial<Case> = {}): Promise<Paper> {
  const doc = await getDocumentProxy(new Uint8Array(pdf)), texts: string[] = [], cut: string[] = [], { width, height } = (await doc.getPage(1)).getViewport({ scale: 4 / 3 });
  for (let i = 1; i <= doc.numPages; i++) {
    const on: { s: string; x: number; y: number }[] = [], sheet = await doc.getPage(i), high = sheet.getViewport({ scale: 1 }).height;
    for (const t of (await sheet.getTextContent()).items) if ("str" in t && t.str.trim()) {
      const letters = (t.transform[3] * 4) / 3, foot = ((high - t.transform[5]) * 4) / 3, from = foot - 0.72 * letters, to = foot + 0.2 * letters, y = Math.round(foot / 5);
      if (to < margin + 1 || from > tall - margin - 1) continue;
      if (from < margin - 2 || to > tall - margin + 2) cut.push(`"${t.str.slice(0, 12)}" on sheet ${i}`);
      on.push({ s: t.str, x: t.transform[4], y });
    }
    texts.push(on.sort((a, b) => a.y - b.y || a.x - b.x).map((t) => t.s).join("").replace(/\s/g, ""));
  }
  return { texts, cut, size: [Math.round(width), Math.round(height)] };
}
/** What is wrong with the paper of a page, given the text of each sheet without its spaces. */
export function wrongOnPaper(c: Case, { texts: sheets, cut, size }: Paper): string[] {
  const wrong: string[] = [], all = sheets.join(""), want = [...c.html.matchAll(/\bw(\d+);/g)].map((m) => +m[1]), got = [...all.matchAll(/w(\d+);/g)].map((m) => +m[1]);
  const lost = want.filter((w) => !got.includes(w)), twice = got.filter((w, i) => got.indexOf(w) !== i), bare = (s: string) => s.replace(/\s/g, "");
  if (lost.length) wrong.push(`${lost.length} of ${want.length} lines are lost, the first is ${lost[0]}`);
  if (twice.length) wrong.push(`on two sheets: ${twice}`);
  if (cut.length) wrong.push(`cut by an edge: ${cut.slice(0, 5)}`);
  if (!lost.length && !twice.length && !c.columns && String(got) !== String(want)) wrong.push(`the order is ${got}`);
  // a line without a mark can be lost as well, so every letter counts
  const letters = (s: string) => s.replace(/[^a-z0-9]/gi, "").length, said = (c.never ?? []).reduce((s, x) => s.replace(x, ""), c.html.replace(/^.*<body>/s, "").replace(/<script>.*?<\/script>|<[^>]+>/gs, "")) + (c.says ?? []).join("");
  if (!lost.length && !twice.length && letters(all) !== letters(said)) wrong.push(`${letters(all)} letters instead of ${letters(said)}`);
  const on = (w: number) => sheets.findIndex((s) => new RegExp(`w${w};`).test(s));
  for (const [first, ...others] of c.together ?? []) for (const w of others) if (on(w) !== on(first)) wrong.push(`w${w} is not on the sheet of w${first}`);
  sheets.forEach((s, i) => { if (!s) wrong.push(`sheet ${i + 1} of ${sheets.length} is empty`); });
  if (c.sheets && sheets.length !== c.sheets) wrong.push(`${sheets.length} sheets instead of ${c.sheets}`);
  if (c.size && c.size.some((x, i) => Math.abs(x - size[i]) > 4)) wrong.push(`the sheets are ${size}, not ${c.size}`);
  for (const s of c.says ?? []) if (!all.includes(bare(s))) wrong.push(`"${s}" is not on the paper`);
  for (const s of c.never ?? []) if (all.includes(bare(s))) wrong.push(`"${s}" is on the paper`);
  return wrong;
}

/** Pictures with a description, every other one waiting for the reader to scroll; then one without, one that is decoration, and a tiny one. */
export const PICTURES = make(() => ({ html: page("img{display:block}", [...Array.from({ length: 8 }, (_, i) => `alt="about${i};"${i % 2 ? ' loading="lazy" width="300" height="200"' : ""}`), "", 'alt=""', 'alt="tiny" width="20" height="20"'].map((a, i) => `${ps(9)}<img src="${O}/picture/${i}" ${a}>`).join("")) }));
const ALL = Array.from({ length: 11 }, (_, i) => i);
type Device = { userAgent: string; screen: { width: number; height: number }; viewport?: { width: number; height: number }; hasTouch?: boolean; isMobile?: boolean; besides?: string };
const CHROME = (system: string, mobile = "") => `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0${mobile} Safari/537.36`, DESKTOP = CHROME("X11; Linux x86_64"), ANDROID = "Linux; Android 10; K";
const hand = (userAgent: string, width: number, height: number): Device => ({ userAgent, screen: { width, height }, viewport: { width, height }, hasTouch: true, isMobile: true }), on = (browser: Pick<Browser, "newPage">, d: Device) => ({ newPage: async (o?: object) => { const { besides, ...device } = d, page = await browser.newPage({ ...o, ...device }); if (besides) await page.addInitScript(besides); return page; } });
/** As they were read from emulators. The unit test of phone.ts has every device; these are printed. */
export const PHONES: Record<string, Device> = {
  "a phone": hand(CHROME(ANDROID, " Mobile"), 412, 915),
  "a phone asking for the desktop site": hand(DESKTOP, 412, 915),
  "an iPhone": hand("Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1", 390, 844),
};
export const TABLET = hand(CHROME(ANDROID), 800, 1280);
const COMPUTERS: Record<string, Device> = {
  "a computer that is used with a finger": { ...hand(CHROME("Windows NT 10.0; Win64; x64"), 1280, 800), isMobile: false },
  "a narrow window": { userAgent: DESKTOP, screen: { width: 1366, height: 768 }, viewport: { width: 390, height: 700 } },
  "a laptop with a touch screen": { userAgent: CHROME("Windows NT 10.0; Win64; x64"), screen: { width: 1366, height: 768 }, /* hasTouch would make a finger the main pointer, which it is not there */ besides: `Object.defineProperty(navigator,"maxTouchPoints",{get:()=>10})` },
};
/** What a phone prints: one sheet with one sentence and the address, and nothing is got ready for it. Chrome itself fetches at every print what a page loads only as the reader scrolls; no picture is fetched a second time. */
async function phones(browser: Browser): Promise<string[]> {
  const wrong: string[] = [], bare = (s: string) => s.normalize("NFKC").replace(/\s/g, "");
  const says = { en: `To print this page, open this address on a computer.${O}/p/offer`, "zh-CN": `请用电脑打开这个网址，再打印。${O}/p/offer` };
  const fold = async (page: Page, width: number, height: number) => { await (await page.context().newCDPSession(page)).send("Emulation.setDeviceMetricsOverride", { width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 1, mobile: true }); await page.waitForTimeout(1500); };
  // The margin is for the browser to fill with the whole address: were it not taken away, the sentence would not fit below it.
  const paper = async (page: Page) => (await sheetsOf(await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4", margin: { top: "10.9in" } }), { margin: -1 })).texts;
  const around = (lang: string) => frameWrapper({ title: "Offer", lang, src: `${O}/doc`, answersUrl: "/a", note: pagePrivacyNote({ lang, email: false }) });
  const copied = (page: Page) => page.frames()[1].evaluate(() => document.querySelectorAll("[data-wd-paper]").length);
  await Promise.all(Object.entries(PHONES).map(async ([who, device], i) => {
    const lang = i === 1 ? "zh-CN" : "en", asked: string[] = [], page = await openFree({ newPage: async (o) => { const p = await on(browser, device).newPage(o); if (i === 2) await p.addInitScript(() => addEventListener("resize", (e) => e.stopImmediatePropagation(), true)); p.on("request", (r) => { if (r.url().includes("/picture/")) asked.push(r.url()); }); return p; } }, PICTURES.html, undefined, undefined, around(lang), "/p/offer?key=secret#part");
    await page.waitForTimeout(1200);
    await page.frames()[1].evaluate(() => { dispatchEvent(new Event("blur")); document.body.click(); scrollTo(0, 900); }); await page.waitForTimeout(900);
    // before it prints, as printing may itself change the window
    await page.emulateMedia({ media: "print" });
    const seen = bare(await page.evaluate(() => document.body.innerText)), fixed = await page.evaluate(() => getComputedStyle(document.body).position !== "static"); await page.emulateMedia({ media: null });
    if (seen !== bare(says[lang])) wrong.push(`${who} has ready for paper: ${seen.slice(0, 120)}`);
    if (fixed) wrong.push(`${who} prints an empty sheet in Safari, where a fixed body is left out`);
    await page.frames()[1].evaluate(() => scrollTo(0, 900)); await page.waitForTimeout(100);
    const sheets = await paper(page); await page.waitForTimeout(300);
    // where there is no Chinese font, the letters of a file cannot be read
    if (sheets.length !== 1 || !bare(sheets[0]).endsWith(`${O}/p/offer`) || lang === "en" && bare(sheets[0]) !== bare(says[lang])) wrong.push(`${who} prints ${sheets.length} sheets: ${sheets.join(" ").slice(0, 120)}`);
    if (!asked.length || new Set(asked).size !== asked.length) wrong.push(`${who} fetches ${asked.length} pictures, of which ${new Set(asked).size} differ`);
    if (await copied(page)) wrong.push(`${who} makes a copy for paper`);
    if ((await page.frames()[1].evaluate(() => scrollY)) !== 900) wrong.push(`${who}: the reader is somewhere else in the page after printing`);
    if (await page.locator("#wd-phone").isVisible()) wrong.push(`${who} shows on the screen what is only for paper`);
    if (i === 0) { await fold(page, 842, 701); if (!(await copied(page))) wrong.push(`${who}, unfolded after that, makes no copy`); }
    await page.close();
  }));
  // a folding phone: open, closed, open again
  const page = await openFree(on(browser, hand(CHROME(ANDROID), 842, 701)), FREE["a long page"].html);
  const whole = async (when: string) => { await page.frames()[1].waitForSelector("iframe[data-wd-paper=ready]", { state: "attached", timeout: 9000 }).catch(() => {}); wrong.push(...wrongOnPaper(FREE["a long page"], await sheetsOf(await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4" }))).map((w) => `a folding phone, ${when}: ${w}`)); };
  await told(page); await whole("open");
  await fold(page, 412, 797);
  const closed = await paper(page);
  if (closed.length !== 1 || !bare(closed[0]).startsWith(bare("To print this page, open this address on a computer."))) wrong.push(`a folding phone, closed, prints ${closed.length} sheets: ${closed[0].slice(0, 80)}`);
  if (await copied(page)) wrong.push("a folding phone, closed, keeps its copy for paper");
  await fold(page, 842, 701); await whole("open again");
  // closed while the copy is being made
  await page.frames()[1].evaluate(async () => { document.body.append("."); await Promise.resolve(); dispatchEvent(new Event("blur")); Object.defineProperty(window, "screen", { value: { width: 412, height: 797 } }); dispatchEvent(new Event("resize")); });
  await page.waitForTimeout(1200); if (await copied(page)) wrong.push("a folding phone, closed while its copy is made, goes on with it");
  await page.close();
  return wrong;
}
/** Prints them, and counts what is asked for before that: by the page, and by its copy. */
export async function printed(browser: Pick<Browser, "newPage">) {
  const by: string[][] = [[], []], page = await openFree({ newPage: async (o) => { const p = await browser.newPage(o); p.on("request", (r) => { if (r.url().includes("/picture/")) by[r.frame().parentFrame()?.parentFrame() ? 1 : 0].push(r.url()); }); return p; } }, PICTURES.html);
  const heard = await told(page); await page.waitForTimeout(300);
  const byPage = by[0].length, byCopy = by[1].length, text = await sheetsOf(await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4" })), all = text.texts.join("");
  await page.close();
  return { heard, byPage, byCopy, pictures: ALL.filter((n) => all.includes(`seen${n};`)), text: { ...text, texts: text.texts.map((t) => t.replace(/seen\d+;/g, "")) } };
}
/** Counts, in the page, the copies that are ready. */
const COPIES = `window.copies=0;addEventListener("message",function(e){if(e.data&&e.data.type==="wd:copy"&&e.data.pages)copies++})`;
/** A page that changes all the time is copied again and again, and still asks for a picture at most twice for all its copies together. */
export async function pictureOnce(browser: Browser): Promise<string[]> {
  const asked: string[] = [], html = page("", `<p>It is <b id="clock"></b></p><img src="${O}/picture/0"><picture><source srcset="${O}/picture/1"><img src="${O}/picture/2"></picture><script>var n=0;setInterval(function(){clock.textContent="12:"+(10+n++)},300)</script>`);
  const p = await openFree({ newPage: async (o) => { const p = await browser.newPage(o); await p.addInitScript(COPIES); p.on("request", (r) => { if (r.url().includes("/picture/") && r.frame().parentFrame()?.parentFrame()) asked.push(r.url().slice(-1)); }); return p; } }, html);
  let copies = 0;
  for (let i = 0; i < 120 && copies < 5; i++) { await p.waitForTimeout(250); copies = Number(await p.frames()[1].evaluate("copies")); }
  const most = Math.max(...["0", "1", "2"].map((n) => asked.filter((x) => x === n).length)), all = (await sheetsOf(await p.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4" }))).texts.join("");
  await p.close();
  return [copies >= 5 ? "" : `${copies} copies instead of 5`, most <= 2 ? "" : `a picture asked for ${most} times by ${copies} copies`, all.includes("seen0;") && all.includes("seen1;") ? "" : "a picture is not on the paper of the last copy"].filter(Boolean).map((w) => `pictures, a clock beside them: ${w}`);
}
/** Every picture is on the first paper: with a mouse, in a narrow window, beside a touch screen, where a finger is all there is, and on a tablet. */
async function pictures(browser: Browser): Promise<string[]> {
  const wrong: string[] = [], is = (what: string, got: unknown, want: unknown) => { if (String(got) !== String(want)) wrong.push(`pictures, ${what}: ${got} instead of ${want}`); };
  wrong.push(...await pictureOnce(browser));
  await Promise.all(Object.entries<Device | null>({ "with a mouse": null, "on a tablet": TABLET, ...COMPUTERS }).map(async ([who, device]) => {
    const d = await printed(device ? on(browser, device) : browser);
    is(`${who}, told`, d.heard, true); is(`${who}, on the first paper`, d.pictures, ALL);
    is(`${who}, asked for by the page while it is copied, those far down among them`, d.byPage < 11, true);
    wrong.push(...wrongOnPaper(PICTURES, d.text).map((w) => `pictures, ${who}: ${w}`));
  }));
  return wrong;
}

const LINE = { en: "This copy is incomplete. Please wait a few seconds and print again.", "zh-CN": "这份内容还不完整，请等几秒再打印一次。" }, bare = (s: string) => s.normalize("NFKC").replace(/\s/g, "");
const marks = (s: string) => [...s.matchAll(/w(\d+);/g)].map((m) => +m[1]);
/** The paper of this moment, whether it has the line, and whether that stands above all else. */
async function now(page: Page, margin = "0") {
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4", margin: { top: margin, right: margin, bottom: margin, left: margin } }), first = await (await getDocumentProxy(new Uint8Array(pdf))).getPage(1), high = first.getViewport({ scale: 1 }).height;
  const items = (await first.getTextContent()).items.flatMap((t) => ("str" in t && t.str.trim() ? [{ s: bare(t.str), top: high - t.transform[5] - 0.72 * t.transform[3], foot: high - t.transform[5] }] : [])).sort((a, b) => a.foot - b.foot);
  const text = await sheetsOf(pdf, { margin: -1 }), all = text.texts.join(""), line = all.includes(bare(LINE.en));
  const own = items.filter((t) => t.s.length > 9 && bare(LINE.en).includes(t.s)), others = items.filter((t) => !own.includes(t));
  return { line, covered: line && others.length > 0 && Math.min(...others.map((t) => t.top)) < Math.max(...own.map((t) => t.foot)), marks: marks(all), all, whole: () => sheetsOf(pdf) };
}
const SAYINGS = ["Short words.", "Words of a second client that are a good deal longer than the first.", "Middle length of words, third client.", "A fourth client says the most of them all, and goes on and on for quite some time."];
const CLOCK = `<b id="clock">12:00:00</b><script>setInterval(function(){clock.textContent=new Date().toTimeString().slice(0,8)},1000)</script>`;
const COUNTDOWN = `<b id="hours">03</b>:<b id="seconds">59</b><script>var left=59;setInterval(function(){left--;seconds.textContent=String((left+60)%60).padStart(2,"0");hours.textContent="03"},1000)</script>`;
/** Sayings that take turns: all are there and one is shown, or one part is written anew. */
const shown = (ms: number) => `${SAYINGS.map((q, i) => `<div class="s${i ? "" : " on"}">${q}</div>`).join("")}<script>(function(){var n=0,s=document.querySelectorAll(".s");setInterval(function(){n++;s.forEach(function(x,i){x.classList.toggle("on",i===n%4)})},${ms})})()</script>`;
const written = (ms: number) => `<div id="quote">${SAYINGS[0]}</div><script>(function(){var n=0,q=${JSON.stringify(SAYINGS)};setInterval(function(){n++;quote.innerHTML="<blockquote>"+q[n%4]+"</blockquote>"},${ms})})()</script>`;
const TURNS: Record<string, string> = { "a clock": CLOCK, "a countdown": COUNTDOWN, "sayings, 3 s": shown(3000), "sayings, 6 s": written(6000), "a clock and sayings, 3 s": CLOCK + shown(3000), "a clock and sayings, 5 s": CLOCK + shown(5000), "a countdown and sayings, 4 s": COUNTDOWN + written(4000), "six parts, three at a time, 4 s": `${Array.from({ length: 6 }, (_, i) => `<div class="s${i < 3 ? " on" : ""}">${`Part ${i} says a good deal about one of our clients. `.repeat(5)}</div>`).join("")}<script>(function(){var n=0,s=document.querySelectorAll(".s");setInterval(function(){n++;s.forEach(function(x,i){x.classList.toggle("on",(i<3)===(n%2===0))})},4000)})()</script>`, "a table that is drawn row by row, 1 s": `<table><tbody id="rows"></tbody></table><script>var turn=0;setInterval(function(){turn++;rows.innerHTML="";for(var i=0;i<4;i++){var r=document.createElement("tr");rows.appendChild(r);r.innerHTML="<td>Price of number "+i+"</td><td>"+(100+turn)+"</td>"}},1000)</script>`, "logos that move up and a bar that turns": `<ul>${[0, 1, 2].map((i) => `<li>Logo of partner number ${i}</li>`).join("")}</ul><i id="bar" style="display:block">.</i><script>setInterval(function(){var u=document.querySelector("ul");u.appendChild(u.firstElementChild)},3000);(function f(){bar.style.transform="rotate("+performance.now()+"deg)";requestAnimationFrame(f)})()</script>` };
/** Printed too early, or while the page changes. What the page shows is on the paper, or the paper says that it is not whole; and then there is no less than a browser prints by itself. */
export async function unfinished(browser: Browser): Promise<string[]> {
  const wrong: string[] = [], is = (what: string, got: unknown, want: unknown) => { if (String(got) !== String(want)) wrong.push(`${what}: ${got} instead of ${want}`); };
  const plain = (html: string, note = true) => frameWrapper({ title: "x", lang: "en", src: `${O}/doc`, answersUrl: "/a", ...(note && { note: pagePrivacyNote({ lang: "en", email: false }) }) });
  const less = (what: string, got: number[], than: number[]) => is(`${what}, lines that a browser prints by itself and are lost`, than.filter((w) => !got.includes(w)), []);
  const never = (html: string) => html.replace("</body>", `<img src="${O}/never" style="position:absolute" width="1" height="1"></body>`);
  // A picture that never answers: until the time for it is over there is no copy.
  const slow = async (html: string, note = true, doc?: string, around = plain(html, note)) => { const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), got: { release?: () => void } = {}; page.on("requestfailed", () => {});
    await page.route("**/*", async (r) => { const u = r.request().url(); if (u.endsWith("/never")) { await new Promise<void>((f) => { const was = got.release; got.release = () => { was?.(); f(); }; }); return r.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><text x="20" y="100" font-size="30">seen0;</text></svg>` }).catch(() => {}); } return u === `${O}/doc` ? r.fulfill({ headers: pageHeaders(O), body: doc ?? pageDocument(html, () => null, { badges: false }) }) : u === `${O}/` ? r.fulfill({ headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": wrapperCsp(O) }, body: around }) : r.abort(); });
    await page.goto(`${O}/`, { waitUntil: "domcontentloaded" }); await page.waitForTimeout(500); return Object.assign(page, { got }); };
  const jobs: (() => Promise<void>)[] = [];
  for (const [name, note] of [["a long page", true], ["a long page", false], ["bars that stay", true], ["bars that stay", false], ["print styles of its own", true], ["as high as the window", true], ["scrolls inside", true], ["no doctype", false]] as const) jobs.push(async () => {
    const html = never(FREE[name].html), what = `${name}${note ? "" : ", without the note"}, printed at once`, alone = pageDocument(html, () => null, { badges: false }).replace(/<script>\(function\(\)\{\s*var KEY=[^]*?<\/script>/, "");
    const page = await slow(html, note), old = await slow(html, note, alone, plain(html, note).replace(/<style>#wd-unfinished.*?<\/style>|<div id="wd-unfinished".*?<\/div>/g, ""));
    const got = await now(page, "0.4in"), was = await now(old, "0.4in");
    is(`${what}, the line`, got.line, true); is(`${what}, the line covers something`, got.covered, false); is(`${what}, the line without our code`, was.line, false); less(what, got.marks, was.marks); if (!was.marks.length) wrong.push(`${what}: nothing to compare with`);
    await page.close(); await old.close();
  });
  jobs.push(async () => { const page = await slow(FREE["a long page"].html.replace("<body>", `<body><img src="${O}/never">`)); const heard = await told(page, 14000);
    is("a picture that never answers, told", heard, true); is("a picture that never answers", wrongOnPaper(FREE["a long page"], await (await now(page)).whole()), []);
    page.got.release?.(); await page.waitForTimeout(400); await told(page); const got = await now(page); is("a picture that comes after all, the line", got.line, false); is("a picture that comes after all", got.all.includes("seen0;") && !wrongOnPaper({ ...FREE["a long page"], says: ["seen0;"] }, await got.whole()).length, true); await page.close(); });
  jobs.push(async () => { // a script puts in a picture that takes its time: the paper is not called whole before the copy has it
    const page = await slow(FREE["a long page"].html); await told(page);
    await page.frames()[1].evaluate(() => { document.body.insertAdjacentHTML("beforeend", "<p>one more line</p>"); }); await page.waitForTimeout(200); await told(page); // from the third copy on a frame is used again
    await page.frames()[1].evaluate((u) => { document.body.insertAdjacentHTML("afterbegin", `<p>${"&nbsp;"}</p><img src="${u}">`); }, `${O}/never`);
    await page.waitForTimeout(2000); is("a picture put in later that is still on its way, the line", (await now(page)).line, true);
    page.got.release?.(); await page.waitForTimeout(100); page.got.release?.(); await told(page, 8000); const got = await now(page); is("a picture put in later, the line", got.line, false); is("a picture put in later, on the paper", got.all.includes("seen0;"), true); await page.close(); });
  jobs.push(async () => { const page = await openFree(browser, FREE["a long page"].html.replace("</body>", `<img src="${O}/broken" alt=""></body>`)); is("a broken picture, told", await told(page, 3000), true); is("a broken picture", wrongOnPaper(FREE["a long page"], await (await now(page)).whole()), []); await page.close(); });
  jobs.push(async () => { // what the reader has just typed, printed at once and a little later, without any other sign that the reader will print
    const c = FREE.questions, page = await openFree(browser, c.html); await told(page); await page.frames()[1].locator("#note").fill("TYPED"); const got = await now(page);
    is("just typed, on the paper", got.all.includes("TYPED"), true); is("just typed, the line", got.line, true); is("just typed, the line covers something", got.covered, false); is("just typed, the page begins on the sheet with the line", marks((await got.whole()).texts[0]).length > 5, true); less("just typed", got.marks, marks(c.html).slice(0, 20));
    is("typed, told", await told(page, 2500), true); is("typed", wrongOnPaper({ ...c, says: ["TYPED"] }, await (await now(page)).whole()), []); await page.close(); });
  jobs.push(async () => { // content that comes after the first copy
    const c = FREE["a long page"], page = await openFree(browser, page_("INITIAL")); await told(page); await page.frames()[1].evaluate((h) => { document.body.innerHTML = h; }, c.html.replace(/^.*<body>|<\/body>.*$/gs, "")); const got = await now(page);
    is("just come, the line", got.line, true); is("just come, sheets: one more than the copy had", (await got.whole()).texts.length, 2); is("just come, lines on the paper", got.marks.length > 20, true); is("come later, told", await told(page, 2500), true);
    const css = FREE["a long page"]; await page.frames()[1].evaluate((s) => { document.head.insertAdjacentHTML("beforeend", s); }, /<style>.*?<\/style>/.exec(css.html)![0]); await page.waitForTimeout(1500); is("come later", wrongOnPaper(c, await (await now(page)).whole()).filter((w) => !w.includes("letters")), []); await page.close(); });
  const turning = Object.entries(TURNS).map(async ([name, html]) => { // from 5 seconds on none of them brings the line, and what is really added does
    const page = await openFree(browser, make(() => ({ html: page_(`<style>.s{display:none}.s.on{display:block}</style>${html}${ps(40)}`) })).html), all = marks(await page.frames()[1].evaluate(() => document.body.textContent!)), at = Date.now();
    await page.evaluate(() => { const w = window as unknown as { lines: number[] }; w.lines = []; setInterval(() => { if (performance.now() > 5000 && ![...document.head.querySelectorAll("style")].some((s) => /^@page.*#wd-unfinished\{display:none\}/.test(s.textContent!))) w.lines.push(Math.round(performance.now())); }, 50); });
    for (const t of [6500, 11500, 16500]) { await page.waitForTimeout(Math.max(0, at + t - Date.now())); if (t === 11500) await page.frames()[1].locator("body").press("Control+p"); const got = await now(page); is(`${name}, after ${t} ms, the line`, got.line, false); is(`${name}, after ${t} ms, its lines`, got.marks, all); }
    is(`${name}, moments with the line after 5 s`, (await page.evaluate("lines")) as number[], []);
    await page.frames()[1].evaluate(() => { document.body.insertAdjacentHTML("beforeend", "<p>One new line</p>"); }); await page.waitForTimeout(80); const got = await now(page); is(`${name}, something added, the line`, got.line, true); is(`${name}, something added, on the paper`, got.all.includes("Onenewline"), true); await page.close(); });
  const later = [
    async () => { // drawn anew every second, and then with other words: the paper has them soon
      const page = await openFree(browser, page_(`<div id="a"></div>${ps(5)}<script>var say="12 seats left";function draw(){a.innerHTML="<p>"+new Date().toTimeString().slice(0,8)+"</p><p>"+say+"</p>"}draw();setInterval(draw,1000)</script>`)); await page.waitForTimeout(14000);
      await page.frames()[1].evaluate(() => { (window as unknown as { say: string }).say = "Sold out"; }); await page.waitForTimeout(4500); is("other words in a part that is drawn every second", (await now(page)).all.includes("Soldout"), true); await page.close(); },
    async () => { // a number that counts up late, beside a clock: the paper has where it ends
      const page = await openFree(browser, page_(`${CLOCK}<p id="sum">0</p>${ps(5)}<script>function count(){var at=performance.now();(function step(){var part=Math.min(1,(performance.now()-at)/2000);sum.textContent=Math.floor(48250*part);if(part<1)requestAnimationFrame(step)})()}</script>`)); await page.waitForTimeout(15000);
      await page.frames()[1].evaluate("count()"); await page.waitForTimeout(2000);
      await page.waitForTimeout(1800); is("a number that has counted up", (await now(page)).all.includes("48250"), true); await page.close(); },
  ].map((f) => f());
  jobs.push(async () => { // the reader asks for other words of the same length, and some of them take a while
    const page = await openFree(browser, page_(`<button onclick="plan.textContent='Yearly, 90 euros';setTimeout(function(){total.textContent='Together 90 euros'},1500)">Yearly</button><p id="plan">Monthly, 9 euros</p><p id="total">Together 9 euros..</p>${ps(5)}`)); await told(page);
    await page.frames()[1].locator("button").click(); const at = Date.now(); await page.waitForTimeout(80); const got = await now(page); is("just asked for, on the paper", got.all.includes("Yearly,90"), true); is("just asked for, the line", got.line, true);
    await page.waitForTimeout(at + 1600 - Date.now()); const late = await now(page); is("come 1.5 s later, on the paper", late.all.includes("Together90"), true); is("come 1.5 s later, the line", late.line, true); await page.close(); });
  jobs.push(async () => { // the reader is where they were, on the page and in a part that scrolls. In the Chrome that people have, nothing is scrolled any more when the page hears of the printing, and the small browser does not do that: here it is done by hand, in the same order, with the page high again a little later
    const page = await openFree(browser, page_(`<div id="box" style="height:200px;overflow:auto">${ps(30)}</div>${ps(60)}`)), at = () => page.frames()[1].evaluate(() => [Math.round(scrollY), document.getElementById("box")!.scrollTop].join()); await told(page);
    await page.frames()[1].evaluate(() => { scrollTo(0, 900); document.getElementById("box")!.scrollTop = 300; }); await page.waitForTimeout(300); is("where the reader was", await at(), "900,300");
    await page.frames()[1].evaluate(() => { document.body.style.display = "none"; scrollTo(0, 0); document.dispatchEvent(new Event("scroll")); dispatchEvent(new Event("beforeprint")); dispatchEvent(new Event("afterprint")); setTimeout(() => { document.body.style.display = ""; document.getElementById("box")!.scrollTop = 0; }, 150); });
    await page.waitForTimeout(500); is("where the reader is after printing", await at(), "900,300"); await page.close(); });
  jobs.push(async () => { // a page that grows all the time: what is on it is on the paper, or the paper says that something is not
    const page = await openFree(browser, page_(`${mark()}<ul></ul><script>var n=5000;setInterval(function(){document.querySelector("ul").insertAdjacentHTML("beforeend","<li>w"+n+++"; more</li>")},250)</script>`)); await page.waitForTimeout(2500);
    for (let i = 0; i < 12; i++) { const before = marks(await page.frames()[1].evaluate(() => document.querySelector("ul")!.textContent!)), got = await now(page); if (!got.line) { is(`a page that grows, print ${i}, lost without a word`, before.filter((w) => !got.marks.includes(w)), []); } await page.waitForTimeout(130); }
    await page.close(); });
  jobs.push(async () => { // a page that stands still is copied once: our own rules, which Firefox changes in place, are no change of the page
    const page = await openFree({ newPage: async (o) => { const p = await browser.newPage(o); await p.addInitScript(COPIES); return p; } }, page_(ps(5))); await told(page); const n = () => page.frames()[1].evaluate("copies"), was = await n();
    await page.frames()[1].evaluate(() => { (document.querySelector("style[data-wd-paper]")!.firstChild as Text).data += " "; }); await page.waitForTimeout(1500); is("a page that stands still, copies", `${was} ${await n()}`, "1 1"); await page.close(); });
  jobs.push(async () => { // one that begins anew at every sign of the reader would never be ready
    const page = await openFree(browser, page_(`<b id="t">.</b>${ps(400)}`)); await page.frames()[1].evaluate(() => { let i = 0; setInterval(() => { document.getElementById("t")!.textContent = `${i++ % 9}`; dispatchEvent(new Event("blur")); }, 15); });
    is("a page that is reached for all the time, told", await told(page, 6000), true); await page.close(); });
  jobs.push(async () => { // a sheet that is full by itself, with a word typed: the line takes the place of none
    const html = page_(`<input id="note">${ps(40).replace(/<p>/g, '<p style="margin:0">')}`), old = await slow(never(html), true, pageDocument(never(html), () => null, { badges: false }).replace(/<script>\(function\(\)\{\s*var KEY=[^]*?<\/script>/, ""), plain(html).replace(/<style>#wd-unfinished.*?<\/style>|<div id="wd-unfinished".*?<\/div>/g, "")), was = await now(old, "0.4in"), one = html.replace(new RegExp(`<p style="margin:0">w${Math.max(...was.marks) + 1};.*(?=</body>)`), ""), page = await openFree(browser, one);
    await told(page); await page.frames()[1].locator("#note").fill("TYPED"); const got = await now(page); is("a full sheet, the line", got.line, true); less("a full sheet", got.marks, was.marks); await old.close(); await page.close(); });
  jobs.push(async () => { // shown by a script, without a new letter in the page
    const page = await openFree(browser, page_(`<div id="more" style="display:none">${ps(5)}</div><p>${mark()}</p>`)), all = 6; await told(page); await page.frames()[1].evaluate(() => { document.getElementById("more")!.style.display = "block"; }); const got = await now(page);
    is("just shown, the line", got.line, true); is("just shown, on the paper", got.marks.length, all); await told(page, 2500); const then = await now(page); is("shown, the line", then.line, false); is("shown, on the paper", then.marks.length, all); await page.close(); });
  await Promise.all([0, 1, 2, 3].map(async () => { for (let job; (job = jobs.shift()); ) await job(); }));
  await Promise.all([...turning, ...later]);
  return wrong;
}
const page_ = (body: string) => page("", body);
/** Many rows put in one by one, by a script and at a key, and many that a button hides and shows: with our code a reader waits about as long as without it, on a phone too. */
export async function quick(browser: Browser): Promise<string[]> {
  const html = page_(`<input id="note"><table><tbody id="rows"></tbody></table><script>function draw(){rows.innerHTML="";for(var i=0;i<3000;i++){var r=document.createElement("tr");r.innerHTML="<td>Customer number "+i+"</td><td>City</td><td>1,234.00</td>";rows.appendChild(r)}}note.oninput=draw</script>`), wrong: string[] = [];
  const alone = (html: string) => pageDocument(html, () => null, { badges: false }).replace(/<script>\(function\(\)\{\s*var KEY=[^]*?<\/script>/, "");
  // from the change to the next frame
  const took = (page: Page, how: string) => page.frames()[1].evaluate(async (how) => { const t = performance.now(), w = window as unknown as { draw: () => void }; if (how === "at a key") document.getElementById("note")!.dispatchEvent(new InputEvent("input", { bubbles: true })); else if (how === "by a script") w.draw(); else document.getElementById(how)!.click(); await new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); })); return performance.now() - t; }, how);
  for (const [who, device] of [["computer", null], ["phone", Object.values(PHONES)[0]]] as const) for (const how of ["by a script", "at a key"]) {
    const ms: number[] = [];
    for (const doc of [undefined, alone(html)]) {
      const page = await openFree(device ? on(browser, device) : browser, html, undefined, doc); await page.waitForTimeout(400); let best = Infinity;
      for (let i = 0; i < 4; i++) { best = Math.min(best, await took(page, how)); await page.waitForTimeout(60); }
      ms.push(best); await page.close();
    }
    if (ms[0] > 2 * ms[1] + 20) wrong.push(`3000 rows ${how}, on a ${who}: ${Math.round(ms[0])} ms, and ${Math.round(ms[1])} without our code`);
  }
  for (const [who, device] of [["computer", null], ["computer, in a narrow window", COMPUTERS["a narrow window"]], ["phone", PHONES["a phone"]]] as const) for (const many of [1000, 3000]) {
    const list = page_(`<style>.off{display:none}</style><button id="half">1</button><button id="other">2</button><button id="all">All</button><div id="list">${Array.from({ length: many }, (_, i) => `<p>Product number ${i}, 1,234.00</p>`).join("")}</div><script>function only(half){for(var i=0;i<list.children.length;i++)list.children[i].classList.toggle("off",half!==null&&i%2!==half)}half.onclick=function(){only(0)};other.onclick=function(){only(1)};all.onclick=function(){only(null)}</script>`);
    const best: Record<string, number>[] = [];
    for (const doc of [undefined, alone(list)]) {
      const page = await openFree({ newPage: async (o) => { const p = await (device ? on(browser, device) : browser).newPage(o); await p.addInitScript(COPIES); return p; } }, list, undefined, doc), ms: Record<string, number> = { half: Infinity, other: Infinity, all: Infinity }; let copies = 0;
      // the copy that is made after each press knows what is hidden
      const copied = async () => { copies++; if (doc || who === "phone") await page.waitForTimeout(60); else await page.frames()[1].waitForFunction((n) => (window as unknown as { copies: number }).copies >= n, copies, { timeout: 15000 }); };
      await copied();
      for (let i = 0; i < 2; i++) for (const id of ["half", "other", "all"]) { ms[id] = Math.min(ms[id], await took(page, id)); await copied(); }
      best.push(ms); await page.close();
    }
    for (const [id, what] of [["half", "hides half of them"], ["other", "shows the other half instead"], ["all", "shows them all again"]]) { const [now, without] = best.map((b) => Math.round(b[id])); if (now > 2 * without + 20) wrong.push(`${many} rows, a button ${what}, on a ${who}: ${now} ms, and ${without} without our code`); }
  }
  return wrong;
}

/** What is wrong with the paper of free pages. */
export async function freePages(browser: Browser): Promise<string[]> {
  const wrong: string[] = [], pics = pictures(browser), hands = phones(browser), late = unfinished(browser), queue = Object.entries(FREE);
  await Promise.all([0, 1, 2].map(async () => {
    for (let next; (next = queue.shift()); ) {
      const [name, c] = next, page = await openFree(browser, c.html);
      if (!(await told(page))) wrong.push(`${name}: the page around does not hear how many sheets there are`);
      if (c.first) await again(page, c.first);
      wrong.push(...wrongOnPaper(c, await sheetsOf(await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4" }), c)).map((w) => `${name}: ${w}`));
      await page.close();
    }
  }));
  return [...wrong, ...(await pics), ...(await hands), ...(await late), ...(await quick(browser))];
}
