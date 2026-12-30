// Part of verify-fit.ts: a slide that does not fit goes on on the next page of paper. What counts is where the letters stand:
// text that is cut off is in a PDF too. Every theme is measured in the layout for print; the export and the public page are
// printed and the PDF is read back, which takes most of a second each.
import dgram from "node:dgram";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { inflateSync } from "node:zlib";
import { chromium, type Browser, type Page } from "playwright-core";
import { getDocumentProxy } from "unpdf";
import { told } from "./verify-fit-free.ts";
import { esc } from "../packages/deck/src/index.ts";
import { renderPdf } from "../apps/web/lib/slides/pdf.ts";
import { slidesReader } from "../apps/web/lib/slides/frame.ts";
import { frameWrapper, pageDocument, pageHeaders, PRINT_AS_SHOWN } from "../apps/web/lib/pages/frame.ts";

const list = (n: number, mark: string) => Array.from({ length: n }, (_, i) => `${mark}${i}; point that has some words to it`);
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}; is a sentence about one more thing that was agreed on.`).join(" ");
const picture = (h: number) => `<p><img src="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${h}"><rect width="900" height="${h}" fill="#7fb3d5"/></svg>`)}"></p>`;
const dots = (n: number, mark = "w") => list(n, mark).map((l) => `- ${l}`).join("\n");
const FITS = [`# Cover`, `## Fits\n\n${dots(3)}`, `<!-- .class: split -->\n\n## Fits\n\n### A\n\n${dots(2)}\n\n### B\n\n${dots(2)}`];
/** Columns of which the first goes on, with something at its end that makes it wide. That comes to the next page, and what stays keeps its lines. */
const wide = (name: string, last: string) => `<!-- .class: split -->\n\n## ${name}\n\n### Left\n\n${list(16, "w").map((l) => `- ${l} and to the factory`).join("\n")}\n\n${last}\n\n### Right\n\n${dots(2, "z")}`;
const under = `\`\`\`\n${list(24, "w").map((l) => l.slice(0, 12)).join("\n")}\n\`\`\``;
/** Every line has a mark, w0; w1; and so on; the lines of a second column have z. */
const LONG: Record<string, string> = {
  table: `## Table\n\n| Model | Description |\n| --- | --- |\n${list(24, "w").map((l, i) => `| ${l} | ${i % 3 ? "Brass" : "Anodised aluminium, colour matched to the sample of the customer, packed in cartons of fifty on export pallets"} |`).join("\n")}`,
  ordered: `## Ordered\n\n${list(20, "w").map((l, i) => `${i + 1}. ${l}`).join("\n")}`,
  nested: `## Nested\n\n- top\n${list(20, "w").map((l) => `  - ${l}`).join("\n")}\n- last`,
  paragraph: `## Paragraph\n\n${words(60)}`,
  item: `## Item\n\n- ${words(60)}\n- short`,
  code: `## Code\n\n\`\`\`\n${list(60, "w").join("\n")}\n\`\`\`\n\nAfter it`,
  columns: `<!-- .class: split -->\n\n## Columns\n\n### Left\n\n${dots(16)}\n\n### Right\n\n${dots(22, "z")}`,
  wrapped: `<!-- .class: split -->\n\n## Wrapped\n\n### Code\n\n\`\`\`\n${list(14, "w").map((l) => `${l}, and a line of code goes on for longer than its column is wide`).join("\n")}\n\`\`\`\n\n### Beside it\n\n${Array.from({ length: 4 }, (_, i) => `- https://www.example.com/catalogue_2027/anodised_aluminium_HX200/z${i};/specification_sheet_final_version.pdf`).join("\n")}`,
  ...Object.fromEntries([["long lines", "## Lines"], ["long lines in the middle", "<!-- .class: center -->\n\n## Lines"]].map(([name, title]) => [name, `${title}\n\n\`\`\`\n${list(16, "w").map((l) => `${l}, and ${"a line of code goes on for longer than the slide is wide, ".repeat(3)}`).join("\n")}\n\`\`\``])),
  // the table goes to the next page, and what stays breaks into the same lines as beside it
  moved: `<!-- .class: split -->\n\n## Moved\n\n### Addresses\n\n${list(14, "w").map((l) => `- https://www.example.com/${l.split(" ")[0]}/anodised_aluminium_HX`).join("\n")}\n\n### A table\n\n${Array.from({ length: 9 }, (_, i) => `- z${i};`).join("\n")}\n\n| Model | Price |\n| --- | --- |\n${list(6, "z").map((l, i) => `| ${l.replace(/\d+;.*/, `${i + 9};`)} | US$1.20 |`).join("\n")}`,
  "wide table": wide("Wide table", `| Model | Price in dollars | Finish of the surface | Certificate |\n| --- | --- | --- | --- |\n${[16, 17, 18].map((i) => `| w${i};HX-200-ANODISED | US$1.20 | Electropolished | ISO-9001-2015 |`).join("\n")}`),
  "wide code": wide("Wide code", `\`\`\`\nw16; const order = await client.orders.create({ model: 1, quantity: 2 });\nw17;\n\`\`\``),
  "wide address": wide("Wide address", `- https://www.example.com/w16;/catalogue_2027/anodised_aluminium_HX200/specification`),
  // both: the addresses stay wide when the table has gone, and the lines beside them get less room
  "wide on both sides": `<!-- .class: split -->\n\n## Both\n\n### Left\n\n${Array.from({ length: 11 }, (_, i) => `- https://www.example.com/w${i};/anodised_aluminium_HX`).join("\n")}\n\n### Right\n\n${list(11, "z").map((l) => `- ${l} and to the factory`).join("\n")}\n\n| Model | Price in dollars | Finish | Certificate |\n| --- | --- | --- | --- |\n| z11;HX-200-ANODISED | US$1.20 | Electropolished | ISO-9001-2015 |`,
  // without a head, and its last row makes the first column wide, once more than there is room for
  ...Object.fromEntries([["bare", ""], ["bare and too wide", "/specification_of_the_surface_and_the_colours_for_the_year"]].map(([name, more]) => [name, `## Bare\n\n<table class="bare">${list(12, "w").map((l, i) => `<tr><td>${l}, and every order is inspected before it leaves the factory with a copy of the report</td><td>z${i}; every order is inspected before it leaves</td></tr>`).join("")}<tr><td>https://www.example.com/w12;/anodised_aluminium${more}</td><td>x</td></tr></table>`])),
  centre: `<!-- .class: center -->\n\n## Centre\n\n${list(16, "w").join("\n\n")}`,
  // with as much code as only just fits, the box of the code gives way in a theme whose columns are as high as the slide
  "code under a picture": `<!-- .class: split -->\n\n## Under\n\n### Left\n\n${picture(360)}\n\n${under}\n\n### Right\n\n${dots(2, "z")}`,
  "code under a picture on the right": `<!-- .class: split -->\n\n## Under\n\n### Left\n\n${dots(2, "z")}\n\n### Right\n\n${picture(360)}\n\n${under}`,
  "centred code": `<!-- .class: center -->\n\n## Centred\n\n> Said\n>\n> \`\`\`\n${list(24, "w").map((l) => `> ${l.slice(0, 12)}`).join("\n")}\n> \`\`\``,
  "centred picture and code": `<!-- .class: center -->\n\n## Centred\n\n${picture(300)}\n\n${under}`,
  parts: `## Parts\n\n${list(9, "w").map((l, i) => `### Part${i}\n\n${l}`).join("\n\n")}`,
  chart: `## Chart\n\n${dots(6)}\n\n{{chart:bar}}\n\nAfter it`,
  "chart in the middle": `<!-- .class: center -->\n\n## Chart\n\n${dots(6)}\n\n{{chart:bar}}\n\nAfter it`,
  row: `## Row\n\n| Model | Text |\n| --- | --- |\n| r1 | short |\n| r2 | ${words(90)} |\n| r3 | short |`,
  picture: `## Picture\n\n${dots(5)}\n\n${picture(1200)}\n\nAfter it`,
  // made smaller, and there is no further page
  alone: `## Alone\n\n${picture(1200)}`,
  // it has room on a page, but not under its titles
  whole: `## Whole\n\n### Under two titles\n\n${picture(540)}`,
};
const NAMES = Object.keys(LONG), join = (slides: string[]) => slides.join("\n\n---\n\n");
export const PAPER = join([...FITS, ...Object.values(LONG), "## End"]);
/** Enough to print again and again. */
const FEW = join([...FITS, LONG.table, LONG.columns, LONG.paragraph, "## End"]), FEW_SLIDES = FITS.length + 4;
const SLIDES = FITS.length + NAMES.length + 1;
const marks = (md: string, mark: string) => [...md.matchAll(new RegExp(`${mark}(\\d+);`, "g"))].map((m) => m[1]).join();

type Runtime = { index: number; total: number; mode: string; paper(): number; go(n: number): void; setMode(m: string): void; printed: { slide: number; pages: number }[] };
declare global { interface Window { webdeck: Runtime } }

const pdfOf = (page: Page, printBackground = true) => page.pdf({ width: "1280px", height: "720px", printBackground, preferCSSPageSize: true });
/** The same browser writes the same file but for the time it was made. */
const bytes = (pdf: Buffer) => pdf.toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, "");
/** Where two files first differ, with what is drawn on a page in plain words. */
function firstDifference(a: Buffer, b: Buffer) {
  const [x, y] = [a, b].map((pdf) => bytes(pdf).replace(/stream\n([^]*?)\nendstream/g, (all, body) => { try { return inflateSync(Buffer.from(body, "latin1")).toString("latin1"); } catch { return all; } }).split("\n").filter((l) => !/\/Length /.test(l)));
  const i = x.findIndex((l, n) => l !== y[n]);
  return `line ${i + 1}: ${JSON.stringify(x.slice(i, i + 3).join(" ").slice(0, 120))}, not ${JSON.stringify(y.slice(i, i + 3).join(" ").slice(0, 120))}`;
}
/** Of each page its text without spaces, which themes put between letters too, and where its letters stand. */
type Read = { text: string; at: { top: number; bottom: number }[] }[];
async function read(pdf: Uint8Array) {
  const doc = await getDocumentProxy(new Uint8Array(pdf)), pages: Read = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), k = 720 / p.getViewport({ scale: 1 }).height, page: Read[number] = { text: "", at: [] };
    for (const i of (await p.getTextContent()).items) if ("str" in i) for (const c of i.str.replace(/\s/g, "")) { page.text += c; page.at.push({ top: 720 - (i.transform[5] + i.transform[3]) * k, bottom: 720 - i.transform[5] * k }); }
    pages.push(page);
  }
  return pages;
}
/** What is wrong with the lines of `md` on paper. `foot`: where they have to end. */
function lines(pages: Read, foot: number, md = PAPER) {
  const wrong: string[] = [], find = (mark: string) => pages.flatMap((p, n) => [...p.text.matchAll(new RegExp(`${mark}(\\d+);`, "gi"))].map((m) => ({ n, is: m[1], ...p.at[m.index] })));
  const w = find("w"), z = find("z"), want = marks(md, "w").split(",");
  const off = want.findIndex((x, i) => w[i]?.is !== x);
  if (off >= 0 || w.length !== want.length) wrong.push(`paper: ${w.length} lines instead of ${want.length}; the first that is not in its place is number ${off + 1}, w${want[off]}`);
  if (z.map((x) => x.is).join() !== marks(md, "z")) wrong.push("paper: the lines of the second column are not each there once, in their order");
  const cut = [...w, ...z].find((x) => x.top < 0 || x.bottom > foot + 1);
  if (cut) wrong.push(`paper: ${cut.is} on page ${cut.n + 1} ends at ${Math.round(cut.bottom)}, past ${foot}`);
  const bare = pages.filter((p) => !p.text).length, pictures = md.split("<img").length - 1;
  if (bare > pictures) wrong.push(`paper: ${bare} pages without text and ${pictures} pictures`);
  return wrong;
}

/** The deck PAPER as a page of its own lays it out for print. */
export async function paper(page: Page): Promise<string[]> {
  const foot = await page.evaluate(() => 720 - (parseFloat(getComputedStyle(document.querySelector(".slide")!).getPropertyValue("--wd-foot")) || 46));
  await page.emulateMedia({ media: "print" });
  const { wrong, pages } = await page.evaluate(({ foot, names, fits, slides }) => {
    const wrong: string[] = [], deck = document.querySelector(".wd-deck")!, was = deck.outerHTML, styles = document.querySelectorAll("style").length;
    // what is too wide for the paper is left out here
    const cells = (s: HTMLElement) => [...s.querySelectorAll<HTMLElement>(":scope > .col, .bare tr:first-child td")], widths = (s: HTMLElement) => cells(s).map((c) => Math.round(c.offsetWidth)).join();
    const columns = [...document.querySelectorAll<HTMLElement>(".slide")].map((s) => (cells(s).some((c) => c.getBoundingClientRect().right > s.getBoundingClientRect().right - parseFloat(getComputedStyle(s).paddingRight) + 1) ? "" : widths(s)));
    dispatchEvent(new Event("beforeprint"));
    const shown = [...document.querySelectorAll<HTMLElement>(".slide")].filter((s) => s.offsetHeight), of = (name: string) => shown.filter((s) => +s.dataset.index! === fits + names.indexOf(name) + 1);
    const box = (s: HTMLElement, e: Element) => { const r = e.getBoundingClientRect(), y = s.getBoundingClientRect(); return { top: r.top - y.top, bottom: r.bottom - y.top, left: r.left - y.left, right: r.right - y.left, h: r.height }; };
    if (window.webdeck.printed.map((p) => p.slide).join() !== names.map((_, i) => fits + i + 1).join()) wrong.push(`paper: not every long slide goes on: ${window.webdeck.printed.map((p) => p.slide)}`);
    if (window.webdeck.total !== slides) wrong.push("paper: the further pages are counted as slides");
    for (const [name, what] of [["picture", "img"], ["alone", "img"], ["whole", "img"], ["chart", "svg"], ["chart in the middle", "svg"], ["row", "tr:nth-child(1) td"]] as const) {
      const found = of(name).flatMap((s) => [...s.querySelectorAll(what)].filter((e) => (e as HTMLElement).getBoundingClientRect().height > 0).map((e) => box(s, e.closest("tr") ?? e)));
      if (!found.length || found.some((r) => r.top < 0 || r.bottom > foot + 20 || r.left < -1 || r.right > 1281)) wrong.push(`paper: ${name}: not whole on a page: ${JSON.stringify(found)}`);
      if (name !== "row" && found.length !== 1) wrong.push(`paper: ${name}: ${found.length} times on paper`);
    }
    // smaller only when it is higher than a page by itself, and then no smaller than it has to be
    if (!of("table").every((s) => /^\s*(Table)?\s*Model/i.test(s.textContent!))) wrong.push("paper: a page of the table does not begin with its head");
    const pages = shown.map((s) => {
      const page: { text: string; at: { top: number; bottom: number }[] } = { text: "", at: [] }, walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT), range = document.createRange(), y = s.getBoundingClientRect().top;
      for (let n: Node | null; (n = walk.nextNode()); ) {
        const e = n.parentElement!;
        if (e.closest(".notes,svg") || getComputedStyle(e).visibility === "hidden") continue;
        for (const m of (n as Text).data.matchAll(/[wz]\d+;/g)) { range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length); const r = range.getBoundingClientRect(); page.at[page.text.length] = { top: r.top - y, bottom: r.bottom - y }; page.text += m[0]; }
        page.text += "·";
      }
      return page;
    });
    for (const name of ["wrapped", "long lines", "long lines in the middle"]) for (const s of of(name)) if ([...s.querySelectorAll("pre")].some((e) => e.scrollWidth > e.clientWidth + 1 || box(s, e).right > 1281) || [...s.querySelectorAll("a")].some((e) => box(s, e).right > 1281)) wrong.push(`paper: ${name}: a line of code or an address is cut off at the side`);
    const small = shown.flatMap((s) => [...s.children].filter((e) => /scale/.test((e as HTMLElement).style.transform)).map((e) => ({ name: names[+s.dataset.index! - fits - 1], ...box(s, e) })));
    if (small.map((s) => s.name).join() !== "row,picture,alone") wrong.push(`paper: made smaller: ${small.map((s) => s.name)}`);
    if (getComputedStyle(of("alone")[0]).alignItems === "center" && small.some((s) => Math.abs(s.left + s.right - 1280) > 4)) wrong.push("paper: made smaller, it is no longer in the middle");
    if (small.some((s) => s.h < 380)) wrong.push(`paper: smaller than needed: ${small.map((s) => Math.round(s.h))}`);
    if (!of("columns").slice(0, 2).every((s) => /w\d+;/.test(s.textContent!) && /z\d+;/.test(s.textContent!))) wrong.push("paper: columns do not go on side by side");
    for (const s of of("columns")) {
      const h = s.querySelector("h2"), lines = [...s.querySelectorAll(".col")].filter((c) => getComputedStyle(c).visibility !== "hidden").map((c) => box(s, c.querySelector("h3,li")!).top);
      if (h && lines.length === 2 && Math.max(...lines) < box(s, h).bottom - 1) wrong.push("paper: columns cover the title");
    }
    for (const s of shown) if (columns[+s.dataset.index! - 1] && widths(s) !== columns[+s.dataset.index! - 1]) wrong.push(`paper: ${names[+s.dataset.index! - fits - 1]}: columns ${widths(s)} wide, not ${columns[+s.dataset.index! - 1]} as on the slide`);
    // one line that is too wide must not push the others off the paper, but for those beside it
    for (const s of shown) {
      const name = names[+s.dataset.index! - fits - 1], walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT), range = document.createRange();
      // in a theme whose columns never get wider it is cut off, as anything too wide is
      if ([...s.querySelectorAll(".col pre")].some((e) => getComputedStyle(e.closest(".col")!).minWidth !== "0px" && e.scrollWidth > e.clientWidth + 1)) wrong.push(`paper: ${name}: a line of code is hidden in its box`);
      if (!/^(wide|bare)/.test(name) || /www|await|ISO/.test(s.textContent!)) continue;
      for (let n: Node | null; (n = walk.nextNode()); ) { range.selectNodeContents(n); if (n.nodeValue!.trim() && getComputedStyle(n.parentElement!).visibility !== "hidden" && range.getBoundingClientRect().right - s.getBoundingClientRect().left > 1281) wrong.push(`paper: ${name}: "${n.nodeValue!.trim().slice(0, 20)}" is off the paper at the side`); }
    }
    boxes(shown);
    letters(shown);
    dispatchEvent(new Event("afterprint"));
    // a slide that has to begin at its top may go on doing so
    if (deck.outerHTML.replaceAll(" wd-top", "") !== was || document.querySelectorAll("style").length !== styles) wrong.push("paper: printing leaves something behind in the page");
    // the most that fits in each: the lines end above the foot, and the box around them does not
    const tight = [["code", "code"], ["code under a picture", "code"], ["code under a picture on the right", "code"], ["centred code", "code"], ["centred picture and code", "code"], ["columns", ".col ul"], ["table", "tbody"]].map(([name, what]) => {
      const n = fits + names.indexOf(name), s = document.querySelectorAll<HTMLElement>(".slide")[n];
      s.querySelectorAll("pre ~ p").forEach((e) => e.remove());
      const lists = [...s.querySelectorAll(what)].map((e) => ({ e, all: what === "code" ? e.textContent!.split("\n") : [...e.children] }));
      const set = (k: number) => lists.forEach(({ e, all }) => (what === "code" ? (e.textContent = all.slice(0, k).join("\n")) : e.replaceChildren(...(all as Element[]).slice(0, k))));
      return { name, n, set, low: 1, high: Math.max(...lists.map((l) => l.all.length)) };
    });
    while (tight.some((t) => t.low < t.high)) {
      const tried = tight.map((t) => { const k = Math.ceil((t.low + t.high) / 2); t.set(k); return k; }), unfit = window.webdeck.unfit().map((u) => u.slide - 1);
      tight.forEach((t, i) => { if (unfit.includes(t.n)) t.high = tried[i] - 1; else t.low = tried[i]; });
    }
    for (const more of [-2, -1, 0, 1]) {
      tight.forEach((t) => t.set(t.low + more));
      // the last row ends right above the line, and the room in its cells reaches below it
      const table = document.querySelectorAll<HTMLElement>(".slide")[fits + names.indexOf("table")].querySelector("table")!, last = document.createRange();
      last.selectNodeContents(table.rows[table.rows.length - 1].cells[0]);
      table.style.marginTop = more ? "" : `${foot - 1 - (last.getBoundingClientRect().bottom - table.closest(".slide")!.getBoundingClientRect().top)}px`;
      dispatchEvent(new Event("beforeprint"));
      const which = more > 0 ? " with one line more than fits" : more ? ` with room for ${-more} more` : " that only just fits";
      for (const { name, n } of tight) {
        const on = [...document.querySelectorAll<HTMLElement>(".slide")].filter((s) => s.offsetHeight && +s.dataset.index! === n + 1);
        if (more > 0 ? on.length < 2 : on.length !== 1) wrong.push(`paper: ${name}${which} takes ${on.length} pages`);
        boxes(on, which);
        letters(on, which);
      }
      dispatchEvent(new Event("afterprint"));
    }
    return { wrong, pages };
    /** No letter is above the paper, and none is hidden below the end of any box around it. */
    function letters(pages: HTMLElement[], which = "") {
      for (const s of pages) {
        const walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT), range = document.createRange(), hides = (e: Element) => getComputedStyle(e).overflowY !== "visible";
        for (let n: Text | null; (n = walk.nextNode() as Text | null); ) {
          const e = n.parentElement!;
          if (!n.data.trim() || e.closest(".notes,svg") || getComputedStyle(e).visibility === "hidden") continue;
          range.setStart(n, n.data.search(/\S/)); range.setEnd(n, n.data.trimEnd().length);
          const r = box(s, range as unknown as Element);
          if (!r.h) continue;
          let b: Element | null = e;
          while (b && b !== s && !(hides(b) && r.bottom > box(s, b).bottom + 1.5)) b = b.parentElement;
          const name = `${names[+s.dataset.index! - fits - 1] ?? "a slide that fits"}${which}`, text = n.data.trim().split("\n").at(-1)!.slice(0, 20);
          if (r.top < -1) wrong.push(`paper: ${name}: "${text}" begins ${Math.round(-r.top)}px above the paper`);
          if (b !== s) wrong.push(`paper: ${name}: "${text}" is hidden in the box of ${b!.tagName}`);
        }
      }
    }
    /** No box with a background or a frame reaches into the footer, and none hides a line of code. */
    function boxes(pages: HTMLElement[], which = "") {
      for (const s of pages) for (const e of s.querySelectorAll<HTMLElement>("*")) {
        const css = getComputedStyle(e);
        if (!e.offsetHeight || css.display === "inline" || css.visibility === "hidden" || e.closest(".notes") || !(/^rgb\(/.test(css.backgroundColor) || /, 0?\.\d+\)$/.test(css.backgroundColor) || css.backgroundImage !== "none" || parseFloat(css.borderLeftWidth))) continue;
        const clipped = parseFloat(/inset\(0px 0px ([\d.]+)/.exec(getComputedStyle(e.closest("table") ?? e).clipPath)?.[1] ?? "0"), bottom = box(s, e).bottom - clipped, name = `${names[+s.dataset.index! - fits - 1]}${which}`;
        if (bottom > foot + 1.5) wrong.push(`paper: ${name}: the box of ${e.tagName} ends at ${Math.round(bottom)} and covers the footer from ${foot}`);
        if (e.tagName !== "PRE") continue;
        const range = document.createRange(), text = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
        let last = 0;
        for (let n; (n = text.nextNode() as Text | null); ) { range.setStart(n, 0); range.setEnd(n, n.data.trimEnd().length); last = range.getBoundingClientRect().bottom - s.getBoundingClientRect().top; }
        if (last > bottom + 1.5) wrong.push(`paper: ${name}: the last lines are hidden in their box`);
        if (!which && bottom - last < parseFloat(css.paddingBottom) - 2) wrong.push(`paper: ${name}: the last line stands at the edge of its box`);
      }
    }
  }, { foot, names: NAMES, fits: FITS.length, slides: SLIDES });
  await page.emulateMedia({ media: null });
  return [...wrong, ...lines(pages, foot)];
}

/** The studio's export: the same pages, and the slides that take more than one. The theme of `html` has page numbers, and it has a watermark. */
export async function exported(html: string): Promise<string[]> {
  const { pdf, continued } = await renderPdf(html, async () => null, AbortSignal.timeout(50_000)), pages = await read(pdf), wrong = lines(pages, 674);
  if (!/20\.?w19;/i.test(pages.map((p) => p.text).join(""))) wrong.push("a numbered list does not count on");
  // a watermark is no text in a PDF: it is a picture laid as tiles
  const doc = await getDocumentProxy(new Uint8Array(pdf));
  for (let n = 1; n <= doc.numPages; n++) if (!(await (await doc.getPage(n)).getOperatorList()).argsArray.some((a) => JSON.stringify(a)?.includes("TilingPattern"))) wrong.push(`page ${n} has no watermark`);
  if (!pages.at(-1)!.text.includes(String(SLIDES))) wrong.push(`the last slide, number ${SLIDES}, says ${pages.at(-1)!.text}`);
  const want = NAMES.flatMap((name, i) => (name === "alone" ? [] : [FITS.length + i + 1])).join();
  return continued.join() === want ? wrong : [...wrong, `says that ${continued} go on, not ${want}`];
}

const CHINESE = "# 第三季度销售汇报\n\n华东区与海外市场 Overseas\n\n---\n\n## 重点事项\n\n- 交货周期**缩短**到十二天\n\n| 型号 | 单价 |\n| --- | --- |\n| 封边机 | 88 |";
/** The export while the service of the themes' fonts names its fonts and never sends one: every word is there, and none as an empty box. */
export async function withoutFonts(build: (md: string) => string): Promise<string[]> {
  const real = dns.promises.lookup, wrong: string[] = [];
  // 192.0.2.1 is kept for examples: nobody answers there
  dns.promises.lookup = (async (host: string, how: never) => (host === "fonts.gstatic.com" ? [{ address: "192.0.2.1", family: 4 }] : real(host, how))) as never;
  try {
    const { pdf } = await renderPdf(build(CHINESE), async () => null, AbortSignal.timeout(50_000), { fonts: 3_000, close: 5_000 }), text = (await read(pdf)).map((p) => p.text).join("").normalize("NFKC");
    for (const word of ["第三季度销售汇报", "华东区与海外市场Overseas", "重点事项", "缩短", "十二天", "型号", "封边机"]) if (!text.includes(word)) wrong.push(`lacks “${word}”: ${text}`);
    const doc = await getDocumentProxy(new Uint8Array(pdf));
    let boxes = 0;
    for (let n = 1; n <= doc.numPages; n++) for (const args of (await (await doc.getPage(n)).getOperatorList()).argsArray) for (const run of args ?? []) if (Array.isArray(run)) boxes += run.filter((g) => g?.originalCharCode === 0).length;
    if (boxes) wrong.push(`${boxes} characters are empty boxes`);
  } finally { dns.promises.lookup = real; }
  return wrong;
}

/** The export of a slide that names something of every kind at an address outside: the browser asks for none of it, and the fonts and the picture that the server got are in the PDF. */
export async function offline(build: (md: string) => string): Promise<string[]> {
  const wrong: string[] = [], asked: string[] = [], real = https.request;
  const outside = http.createServer((q, r) => { asked.push(`${q.method} ${q.url}`); r.end("x"); }).on("connection", () => asked.push("a connection")), calls = dgram.createSocket("udp4").on("message", () => asked.push("a call"));
  const font = readFileSync(createRequire(import.meta.url).resolve("next/dist/compiled/@vercel/og/Geist-Regular.ttf")), service = http.createServer((q, r) => { r.setHeader("access-control-allow-origin", "*"); r.setHeader("content-type", q.url!.startsWith("/css2") ? "text/css" : "font/ttf"); r.end(q.url!.startsWith("/css2") ? "@font-face{font-family:Outside;src:url(https://fonts.gstatic.com/outside.ttf)}" : font); });
  await Promise.all([outside, service].map((s) => new Promise<void>((r) => { s.listen(0, "127.0.0.1", r); })).concat(new Promise<void>((r) => { calls.bind(0, "127.0.0.1", r); })));
  const port = (s: { address(): unknown }) => (s.address() as AddressInfo).port, at = `http://127.0.0.1:${port(outside)}`;
  // the font service is played here, for this slide only: other exports run at the same time
  https.request = ((url: URL, options: https.RequestOptions, done: (r: http.IncomingMessage) => void) => (/family=Outside|outside\.ttf/.test(url.href) ? http.request(`http://127.0.0.1:${port(service)}${url.pathname}${url.search}`, { method: options.method, headers: options.headers }, done) : real(url, options, done))) as typeof https.request;
  const links = ["stylesheet", "icon", "manifest", "preload", "prefetch", "preconnect"].map((rel) => `<link rel="${rel}" as="image" href="${at}/${rel}">`).join("");
  const loads = `<img src="${at}/picture.png"><video src="${at}/video"></video><iframe src="${at}/frame"></iframe><object data="${at}/object"></object><script src="${at}/script"></script>`;
  const scripts = `<script type="speculationrules">{"prefetch":[{"urls":["${at}/next"],"eagerness":"immediate"}]}</script><script>fetch("${at}/fetch").catch(() => {});open("${at}/window");new WebSocket("${at.replace("http", "ws")}/socket");const call=new RTCPeerConnection({iceServers:[{urls:"stun:127.0.0.1:${port(calls)}"}]});call.createDataChannel("x");call.createOffer().then((o)=>call.setLocalDescription(o))</script>`;
  const html = build(`## 报价 Price\n\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outside"><p style="font-family:Outside">Outside</p>\n\n<div>${loads}${links}${scripts}</div>`), pictures: string[] = [];
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  try {
    const { pdf } = await renderPdf(html, async (url) => { pictures.push(url); return url.endsWith(".png") ? { data: png, type: "image/png" } : null; }, AbortSignal.timeout(50_000)), file = Buffer.from(pdf).toString("latin1");
    if (asked.length) wrong.push(`the browser asked for ${asked.join(", ")}`);
    if (!/\/BaseFont \/\w+\+Geist-Regular/.test(file)) wrong.push("the font from outside is not in the PDF");
    if (!pictures.includes(`${at}/picture.png`) || !/\/Subtype \/Image/.test(file)) wrong.push("the picture is not in the PDF");
    await fetch(at).then((r) => r.text());
    if (!asked.includes("GET /")) wrong.push("the address outside does not note who asks");
  } finally { https.request = real; for (const s of [outside, service]) { s.closeAllConnections(); s.close(); } calls.close(); }
  return wrong;
}

/** The page a reader gets: the slides in a frame, which has to be as high as all pages before printing begins. */
export async function inFrame(browser: Browser, build: (md: string) => string): Promise<string[]> {
  const wrong: string[] = [], says = (ok: boolean, what: string) => { if (!ok) wrong.push(what); };
  const open = async (md: string, query = "", still = false) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: still ? "reduce" : null }), html = slidesReader({ html: build(md), lang: "en", title: "x", langs: ["en"], end: "", head: "" });
    await page.route(/^https?:/, (r) => (r.request().url().startsWith("http://deck/") ? r.fulfill({ contentType: "text/html; charset=utf-8", body: html }) : r.abort()));
    await page.addInitScript("window.__name = (f) => f");
    await page.goto(`http://deck/${query}`);
    const slides = page.frames()[1];
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"));
    return { page, slides, text: async () => (await read(await pdfOf(page))).map((p) => p.text),
      heard: (n: number) => page.waitForFunction((n) => +getComputedStyle(document.documentElement).getPropertyValue("--wd-pages") === n, n, { timeout: 3000 }).catch(() => says(false, `the page around does not hear of ${n} pages`)) };
  };
  await Promise.all([
    async () => {
      const { page, slides, text, heard } = await open(FEW);
      says(await slides.evaluate(() => !document.querySelector(".wd-page")), "pages are made as the page opens");
      const now = await text();
      says(now.length === FEW_SLIDES && now.every(Boolean), `printed before anything is made ready: ${now.length} pages for ${FEW_SLIDES} slides`);
      // made, and the page around has not heard of it
      const n = await slides.evaluate(() => window.webdeck.paper());
      says(n > FEW_SLIDES && JSON.stringify(await text()) === JSON.stringify(now), "printed before the page around knows how many pages there are, it is not as it was");
      await page.keyboard.press("Control");
      await heard(n);
      const ready = await read(await pdfOf(page));
      says(ready.length === n, `${ready.length} pages of paper instead of ${n}`);
      wrong.push(...lines(ready, 674, FEW));
      await page.setViewportSize({ width: 500, height: 900 });
      says(JSON.stringify(await text()) === JSON.stringify(ready.map((p) => p.text)), "printed after the window changed, it is not the same");
      await slides.evaluate(() => window.webdeck.setMode("present"));
      says(JSON.stringify(await text()) === JSON.stringify(ready.map((p) => p.text)), "printed after the reader began to present, it is not the same");
      // a font that arrives late: letters of another size, printed at once and again when it has settled
      const { bigger, kept } = await slides.evaluate(() => { document.head.appendChild(document.createElement("style")).textContent = ".slide li, .slide p { font-size: 36px !important; }"; document.fonts.dispatchEvent(new Event("loadingdone")); const { printed, total } = window.webdeck, made = printed.reduce((a, p) => a + p.pages, 0); return { bigger: total + made - printed.length, kept: document.querySelectorAll(".wd-page").length > made }; });
      says(kept, "the pages that the page around still counts on are gone at once");
      const early = await text();
      says(bigger > n && [n, bigger].includes(early.length) && early.every(Boolean) && marks(early.join(""), "z") === marks(FEW, "z"), `printed just as a font arrives: ${early.length} pages, ${early.filter((t) => !t).length} empty`);
      await heard(bigger);
      await page.waitForTimeout(1100);
      const late = await read(await pdfOf(page));
      says(late.length === bigger, `after a late font ${late.length} pages instead of ${bigger}`);
      wrong.push(...lines(late, 674, FEW));
      await page.close();
    },
    // making ready changes nothing that the reader sees
    ...(["web", "present"] as const).map((mode) => async () => {
      const { page, slides, heard } = await open(FEW.replace("## Table", `## Table\n\n<input value="abc">`), `?mode=${mode}#/${FITS.length + 1}`);
      // on a phone the slides are longer than while they are measured: at the end the reader would be pulled up
      if (mode === "web") await page.setViewportSize({ width: 390, height: 844 });
      const state = () => slides.evaluate(() => { const s = document.querySelector(".wd-active")!, i = document.querySelector<HTMLInputElement>("section:not(.wd-page) input")!; return JSON.stringify([scrollX, scrollY, s.scrollTop, window.webdeck.index, window.webdeck.mode, window.webdeck.total, document.activeElement === i, i.selectionStart, body(), location.hash]); function body() { return document.body.className; } });
      await slides.evaluate(() => { document.head.appendChild(document.createElement("style")).textContent = "*,*::before,*::after{transition:none!important;animation:none!important}"; const i = document.querySelector("input")!; i.focus({ preventScroll: true }); i.setSelectionRange(2, 2); if (window.webdeck.mode === "web") scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); else document.querySelector(".wd-active")!.scrollTo({ top: 150, behavior: "instant" }); });
      await page.waitForTimeout(500);
      const before = await state(), shot = await page.screenshot();
      await slides.evaluate((mode) => (mode === "web" ? document.documentElement.dispatchEvent(new MouseEvent("mouseleave")) : dispatchEvent(new Event("blur"))), mode);
      await heard(await slides.evaluate(() => window.webdeck.printed.reduce((a, p) => a + p.pages - 1, window.webdeck.total)));
      await page.waitForTimeout(100);
      says(before.includes("true,2") && !/^\[0,0,0,/.test(before), `${mode}: the check itself has not scrolled or focused: ${before}`);
      says(before === await state(), `${mode}: making the pages ready moves the reader: ${before}, then ${await state()}`);
      says(shot.equals(await page.screenshot()), `${mode}: making the pages ready changes the picture on the screen`);
      // a picture that arrives late makes one more slide too long
      const late = await slides.evaluate((src) => { const i = new Image(); document.querySelector("section:not(.wd-page) ul")!.after(i); i.src = src; return i.decode().then(() => window.webdeck.printed.length); }, /data:[^"]+/.exec(picture(1200))![0]);
      says(await slides.waitForFunction((n) => window.webdeck.printed.length === n, 4, { timeout: 3000 }).then(() => true, () => false), `${mode}: a late picture is not noticed: ${late} slides go on`);
      await page.close();
    }),
    // too much for a slide, and room for it in the middle of a large window
    async () => {
      const { page, slides, heard } = await open(`<!-- .class: cover -->\n\n# Cover\n\n${dots(12)}\n\n---\n\n${LONG.table}`, "?mode=web", true);
      await page.setViewportSize({ width: 1440, height: 1400 });
      await page.waitForTimeout(100);
      const top = () => slides.evaluate(() => Math.round(document.querySelector("h1")!.getBoundingClientRect().top)), was = await top();
      await page.keyboard.press("Control");
      await heard(await slides.evaluate(() => window.webdeck.printed.reduce((a, p) => a + p.pages - 1, window.webdeck.total)));
      says(await slides.evaluate(() => !!document.querySelector(".wd-top")), "web page: the check itself: the cover is not higher than a slide");
      says(was === (await top()), `web page: after Ctrl the title of the cover is at ${await top()}, not at ${was}`);
      await page.close();
    },
    // slides that fit are printed as if none of this existed
    async () => {
      // without motion: a title that is still coming in is drawn at the same place, but written into the file in another way
      const [{ page, slides }, plain] = await Promise.all([open(join(FITS), "", true), open(join(FITS), "", true)]);
      // an attribute that became empty is no change
      const inside = () => slides.evaluate(() => document.documentElement.outerHTML.replaceAll(' class=""', "")), was = await inside();
      await page.keyboard.press("Control");
      await page.waitForTimeout(100);
      says(was === await inside(), "slides that fit: something is put in the page");
      // nothing of the runtime runs when this one is printed
      await plain.slides.evaluate(() => addEventListener("beforeprint", (e) => e.stopImmediatePropagation(), true));
      const [a, b] = [await pdfOf(page), await pdfOf(plain.page)];
      says(bytes(a) === bytes(b), `slides that fit: the paper is not as it was: ${firstDifference(a, b)}`);
      await page.close();
      await plain.page.close();
    },
  ].map((run) => run()));
  return wrong;
}

/**
 * What is wrong with the colours a reader gets on paper: they have to be the same whether "Background graphics" is ticked or not.
 * This small browser prints them when it is ticked. In the Chrome that people have the tick does not reach a sandboxed frame, so
 * there a page without PRINT_AS_SHOWN stays white either way.
 */
export async function inColour(browser: Browser, slides: string): Promise<string[]> {
  const free = `<!doctype html><html><head><style>body{margin:0}h1{margin:0;padding:80px;background:#10243e;color:#fff}</style></head><body><h1>Offer</h1></body></html>`;
  const pages = {
    slides: { "/": slidesReader({ html: slides, lang: "en", title: "x", langs: ["en"], end: "", head: "" }) },
    "a free page": { "/": frameWrapper({ title: "x", lang: "en", src: "http://deck/doc" }), "/doc": pageDocument(free, () => null, { badges: false }) },
  };
  /** Whether both ways of printing give the same file. */
  const same = async (at: Record<string, string>) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
    await page.route(/^https?:/, (r) => { const { host, pathname } = new URL(r.request().url()), body = host === "deck" ? at[pathname] : undefined; return body ? r.fulfill({ headers: pathname === "/doc" ? pageHeaders("http://deck") : { "content-type": "text/html; charset=utf-8" }, body }) : r.abort(); });
    await page.goto("http://deck/", { waitUntil: "load" });
    if (at["/doc"]) await told(page);
    const [off, on] = [await pdfOf(page, false), await pdfOf(page, true)];
    await page.close();
    return bytes(off) === bytes(on);
  };
  const without = (at: Record<string, string>) => Object.fromEntries(Object.entries(at).map(([path, html]) => [path, html.replace(PRINT_AS_SHOWN, "").replace(esc(PRINT_AS_SHOWN), "")]));
  return (await Promise.all(Object.entries(pages).map(async ([name, at]) => [
    ...((await same(at)) ? [] : [`${name}: printed without "Background graphics" the colours are missing`]),
    ...((await same(without(at))) ? [`${name}: the check itself: this browser prints no colours when it is told to`] : []),
  ]))).flat();
}

/**
 * What is wrong with a public page that nobody has clicked in: Ctrl has to make its pages ready and an arrow has to turn its slides.
 * As in the Chrome that people have, the frame runs in a process of its own. The small browser cannot print such a frame, so nothing is printed here.
 */
export async function unclicked(build: (md: string) => string): Promise<string[]> {
  const wrong: string[] = [], says = (ok: boolean, what: string) => { if (!ok) wrong.push(what); };
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--site-per-process"] });
  const first = `<script>addEventListener("message",(e)=>{if(e.data.type==="wd:state")window.first??=[e.data.focus,document.activeElement.id]})</script>`;
  const open = async (more = "") => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), html = slidesReader({ html: build(FEW), lang: "en", title: "x", langs: ["en"], end: "", head: first }).replace("</body></html>", () => `${more}</body></html>`);
    await page.route(/^https?:/, (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: r.request().url().startsWith("http://deck/") ? html : "another page" }));
    await page.goto("http://deck/?mode=present");
    return page;
  };
  const pages = (page: Page) => page.evaluate(() => +getComputedStyle(document.documentElement).getPropertyValue("--wd-pages"));
  const begun = (page: Page) => page.waitForFunction(() => "webdeck" in window).then(() => page.waitForTimeout(300));
  const ways: Record<string, (page: Page) => Promise<unknown>> = { opened: async () => {}, reloaded: (page) => page.reload(), "come back to": async (page) => { await page.goto("http://other/"); await page.goBack(); } };
  await Promise.all([
    ...Object.entries(ways).map(async ([how, come]) => {
      const once = async () => {
        const found: string[] = [], page = await open();
        await begun(page);
        await come(page);
        await begun(page);
        if ((await pages(page)) !== 0) found.push(`${how}: pages are made as the page opens`);
        await page.keyboard.press("ArrowRight");
        await page.waitForFunction(() => window.webdeck.index === 2, null, { timeout: 2000 }).catch(() => found.push(`${how}, without a click: an arrow does not turn the slide`));
        await page.keyboard.press("Control");
        await page.waitForFunction((n) => +getComputedStyle(document.documentElement).getPropertyValue("--wd-pages") > n, FEW_SLIDES, { timeout: 2000 }).catch(() => found.push(`${how}, without a click: Ctrl does not make the pages ready`));
        return found;
      };
      // once in 1520 pages on a busy machine, page and frame both had the focus and this browser still sent the keys nowhere
      if ((await once()).length) wrong.push(...(await once()));
    }),
    // the reader is in a control of the page around before the slides say anything
    (async () => {
      const page = await open(`<input id="own"><script>document.getElementById("own").focus()</script>`);
      await begun(page);
      const [said, on] = await page.evaluate(() => [JSON.stringify((window as unknown as { first: unknown }).first), document.activeElement!.id]);
      says(said === '[false,"own"]', `a control outside: the check itself: the slides said ${said} first`);
      says(on === "own", "a control outside loses the focus to the slides");
    })(),
  ]);
  await browser.close();
  return wrong;
}
