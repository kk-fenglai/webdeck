#!/usr/bin/env node
// Drives in-place editing in a real browser, on editable builds opened without a server: types into the page and
// checks what reaches the Markdown source.
//   CHROMIUM_PATH=/path/to/chrome node --import tsx scripts/e2e-inline-edit.mjs
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle } from "esbuild";
import { chromium } from "playwright-core";
import { buildDeck } from "../packages/deck/src/markdown.ts";
import { themeCss } from "../packages/deck/src/theme-css.ts";
import { proposalTemplate } from "../apps/web/lib/templates.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "apps/web");
const { outputFiles } = await bundle({
  stdin: { contents: 'import { attachEditing } from "@/components/deck-editing"; import { inlineMarkdown } from "@/lib/inline-edit"; window.editing = { attachEditing, inlineMarkdown };', resolveDir: web },
  alias: { "@": web }, bundle: true, write: false, format: "iife",
});
const EDITING = outputFiles[0].text;

const fixture = (name) => readFileSync(join(root, "examples/fixtures", name), "utf8");
const TEMPLATE = proposalTemplate("en", { company: "Acme", customer: "Globex", country: "DE", rep: "Lee", title: "Proposal" });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`); };

/** Opens an editable build of `md`; `source()` is the Markdown after the edits made so far. */
async function open(md, mode = "web") {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent(buildDeck(md, { for: "studio", editable: true, themeCss }).html.replace("</head>", `<meta name="webdeck:mode" content="${mode}"></head>`));
  await page.waitForFunction(() => !!window.webdeck);
  // the studio keeps the runtime's shortcuts (M, F, arrows) away from the page the same way
  // and a click on a slide selects its page there instead of advancing the deck
  await page.evaluate(() => {
    window.addEventListener("keydown", (e) => { if (!e.metaKey && !e.ctrlKey && !e.altKey) e.stopImmediatePropagation(); }, true);
    document.addEventListener("click", (e) => { if (e.target.closest("section.slide")) e.stopPropagation(); }, true);
  });
  await page.addScriptTag({ content: EDITING });
  await page.evaluate((source) => {
    window.source = source;
    window.calls = { undo: 0, save: 0 };
    window.editing.attachEditing(window, {
      md: source, enabled: () => true, emit: (next) => { window.source = next; },
      undo: () => window.calls.undo++, redo: () => {}, save: () => window.calls.save++, labels: { bold: "B", link: "Link", apply: "OK" },
    });
  }, md);
  return { page, errors, source: () => page.evaluate(() => window.source) };
}
const block = (page, text) => page.locator("[data-wd-at]").filter({ hasText: text }).last();
const clickEnd = async (page, text) => { await block(page, text).click({ position: { x: 12, y: 12 } }); await page.keyboard.press("End"); };
/** The text a reader sees, slide by slide; the zero-width spaces that hold the caret next to a mark are not seen. */
const shownText = (page) => page.evaluate(() => [...document.querySelectorAll("section.slide")].map((s) => s.innerText.replace(/\u200b/g, "").replace(/\s+/g, " ").trim()).join(" | "));

// 1. Every marked block reads back as exactly the source it points at.
for (const [name, md] of [["template", TEMPLATE], ["proposal-filled", fixture("proposal-filled.md")], ["report-zh", fixture("report-zh.md")]]) {
  const { page, errors } = await open(md);
  const blocks = await page.evaluate((source) => [...document.querySelectorAll("[data-wd-at]")].map((el) => {
    const [start, end] = el.dataset.wdAt.split(":").map(Number);
    return { want: source.slice(start, end), got: window.editing.inlineMarkdown(el, el.tagName === "TD" || el.tagName === "TH") };
  }), md);
  const off = blocks.filter((b) => b.want !== b.got);
  check(`${name}: ${blocks.length} blocks read back verbatim`, blocks.length > 5 && off.length === 0, off.slice(0, 3).map((b) => `${JSON.stringify(b.want)} → ${JSON.stringify(b.got)}`).join("; "));
  check(`${name}: no page errors`, errors.length === 0, errors.join("; "));
  await page.close();
}

// 2. Edits land in the source at that place and nowhere else.
{
  const { page, errors, source } = await open(TEMPLATE);
  let want = TEMPLATE;
  const step = async (name, change) => { want = change(want); const got = await source(); check(name, got === want, got === want ? "" : `source differs near ${JSON.stringify(got.slice(firstDiff(got, want) - 20, firstDiff(got, want) + 40))}`); };
  const firstDiff = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };

  await clickEnd(page, "About us");
  await page.keyboard.type(" & team");
  await step("typing in a heading", (s) => s.replace("## About us", "## About us & team"));

  await page.locator(".wd-todo", { hasText: "To confirm: year" }).first().click();
  await page.keyboard.type("1998");
  await step("typing over a placeholder replaces it", (s) => s.replace("[[To confirm: year]]", "1998"));
  check("the placeholder is gone from the page", await page.locator(".wd-todo", { hasText: /^To confirm: year$/ }).count() === 0);

  await clickEnd(page, "Shipped to");
  await page.keyboard.press("Enter");
  check("an empty new item is not written yet", await source() === want);
  await page.keyboard.type("Offices in *3* cities");
  await step("enter adds a list item", (s) => s.replace(/(- Shipped to .*\n)/, "$1- Offices in \\*3\\* cities\n"));

  for (let i = 0; i < "Offices in *3* cities".length; i++) await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await step("backspace on the emptied item removes its line", (s) => s.replace("- Offices in \\*3\\* cities\n", ""));
  check("the caret moved to the item before", await page.evaluate(() => document.activeElement?.textContent?.startsWith("Shipped to")));

  await clickEnd(page, "Annual capacity");
  await page.keyboard.type(" per year");
  await step("a source chip survives an edit next to it", (s) => s.replace("{{src: company-profile.pdf p.2}}", "{{src: company-profile.pdf p.2}} per year"));

  const cell = page.locator("td[data-wd-at]").first();
  await cell.scrollIntoViewIfNeeded();
  const before = await cell.evaluate((el) => { const [a, b] = el.dataset.wdAt.split(":").map(Number); return [a, b]; });
  await cell.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" | X");
  await step("typing in a table cell, pipe escaped", (s) => s.slice(0, before[1]) + " \\| X" + s.slice(before[1]));
  await page.keyboard.press("Enter");
  check("enter does nothing in a table cell", await source() === want);

  const lastWord = async () => { await clickEnd(page, "Why us"); await page.keyboard.press("Shift+Control+ArrowLeft"); };
  await lastWord();
  await page.keyboard.press("Control+b");
  await step("ctrl+b makes the selected word bold", (s) => s.replace("## Why us", "## Why **us**"));
  await lastWord();
  check("the formatting bar shows on a selection", await page.locator(".wd-edit-bar.wd-on").waitFor({ timeout: 2000 }).then(() => true, () => false));
  await page.locator(".wd-edit-bar button", { hasText: "B" }).click();
  await step("the bar's bold button takes it off again", (s) => s.replace("## Why **us**", "## Why us"));

  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+s");
  check("ctrl+z and ctrl+s go to the studio", JSON.stringify(await page.evaluate(() => window.calls)) === '{"undo":1,"save":1}');

  // what the page shows after the edits is what a rebuild of the edited source shows
  const live = await shownText(page);
  const rebuilt = await open(want);
  const fresh = await shownText(rebuilt.page);
  let d = 0; while (d < live.length && live[d] === fresh[d]) d++;
  check("the edited page matches a rebuild of its source", live === fresh, live === fresh ? "" : `${JSON.stringify(live.slice(d - 30, d + 30))} vs ${JSON.stringify(fresh.slice(d - 30, d + 30))}`);
  check("no page errors while editing", errors.length === 0, errors.join("; "));
  check("the published build carries no editing marks", !/data-wd-(at|raw)|contenteditable/.test(buildDeck(want, { for: "readers", themeCss }).html));
  await page.close();
}

// 3. The same in the 16:9 slide view.
{
  const { page, source } = await open(TEMPLATE, "present");
  await page.evaluate(() => window.webdeck.go(2));
  await clickEnd(page, "About us");
  await page.keyboard.type("!");
  check("typing in a heading in slide view", await source() === TEMPLATE.replace("## About us", "## About us!"));
  await page.close();
}

await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
