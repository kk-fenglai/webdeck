// Part of verify-fit.ts: a free page on paper. Every line of these pages has a mark, w0; w1; and so on. All of them have to be on
// the paper, once and in order: a line that is cut in two stands on both sheets, and one that is lost on none.
import type { Browser, Page } from "playwright-core";
import { getDocumentProxy } from "unpdf";
import { frameWrapper, pageDocument, pageHeaders, wrapperCsp } from "../apps/web/lib/pages/frame.ts";
import { pagePrivacyNote } from "../apps/web/lib/privacy-note.ts";

type Case = { html: string; sheets?: number; size?: [number, number]; /** The margin of its sheets; 36 unless the page says so. */ margin?: number; /** Before it is printed, in the page. */ first?: string; says?: string[]; never?: string[]; columns?: true; /** Lines that stand on one sheet. */ together?: number[][] };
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
  "a picture higher than paper": make(() => ({ html: page("", part(picture(1600)) + part(ps(3))) })),
  "no doctype": make(() => ({ html: page("body{height:100%}", ps(50), "") })),
  "questions": make(() => ({ html: page("", part(ps(20)) + Array.from({ length: 6 }, (_, i) => `<fieldset data-wd-question="q${i}"><legend>${mark()} Which size?</legend>${["a", "b", "c"].map((v) => `<label><input type="radio" name="q${i}" value="${v}"> ${v}</label><br>`).join("")}</fieldset>`).join("") + `<p><input id="note" size="30"></p><p id="later"></p>`),
    first: `document.getElementById("note").value="typed by the reader";document.getElementById("later").textContent="opened by a click";document.getElementById("note").dispatchEvent(new Event("input",{bubbles:true}));dispatchEvent(new Event("blur"))`, says: ["typed by the reader", "opened by a click"] })),
};

const O = "http://deck";
export async function openFree(browser: Pick<Browser, "newPage">, html: string, view: { width: number; height: number } | null = { width: 1280, height: 720 }, doc = pageDocument(html, () => null, { badges: false }), around = frameWrapper({ title: "x", lang: "en", src: `${O}/doc`, answersUrl: "/a", note: pagePrivacyNote({ lang: "en", email: false }) })): Promise<Page> {
  const page = await browser.newPage({ viewport: view });
  await page.route("**/*", (r) => { const u = r.request().url(); return u === `${O}/doc` ? r.fulfill({ headers: pageHeaders(O), body: doc }) : u === `${O}/` ? r.fulfill({ headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": wrapperCsp(O) }, body: around }) : r.abort(); });
  await page.goto(`${O}/`);
  return page;
}
/** Until the page around has been told of the paper, or not in time. */
export const told = (page: Page) => page.waitForFunction(() => [...document.head.querySelectorAll("style")].some((s) => s.textContent!.startsWith("@page")), null, { timeout: 9000 }).then(() => true, () => false);
/** Changes the page as a reader does, and waits for the new copy. */
export async function again(page: Page, change: string) {
  const doc = page.frames()[1], copies = () => doc.evaluate(() => document.querySelector("iframe[data-wd-paper=ready]")?.getAttribute("srcdoc")?.length);
  const was = await copies();
  await doc.evaluate(change);
  for (let i = 0; i < 100 && (await copies()) === was; i++) await page.waitForTimeout(30);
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

/** What is wrong with the paper of free pages. */
export async function freePages(browser: Browser): Promise<string[]> {
  const wrong: string[] = [], queue = Object.entries(FREE);
  await Promise.all([0, 1, 2].map(async () => {
    for (let next; (next = queue.shift()); ) {
      const [name, c] = next, page = await openFree(browser, c.html);
      if (!(await told(page))) wrong.push(`${name}: the page around does not hear how many sheets there are`);
      if (c.first) await again(page, c.first);
      wrong.push(...wrongOnPaper(c, await sheetsOf(await page.pdf({ preferCSSPageSize: true, printBackground: true, format: "A4" }), c)).map((w) => `${name}: ${w}`));
      await page.close();
    }
  }));
  return wrong;
}
