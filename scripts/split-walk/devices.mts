// Temporary: phones, a tablet and computers, printed by the browser itself, before (/tmp/base) and now.  devices.mts <chrome|firefox|webkit> <0|1>
import { execFileSync } from "node:child_process"; import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"; import { createRequire } from "node:module";
import * as now from "../../apps/web/lib/pages/frame.ts"; import { PHONES, sheetsOf, TABLET, told } from "../verify-fit-free.ts"; import { lost, onlySentence, SAYS, serve } from "./site.mts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), [engine, half] = process.argv.slice(2);
const site = await serve(0, { before: (await import("/tmp/base/apps/web/lib/pages/frame.ts")) as never, now }); mkdirSync("/tmp/shots", { recursive: true });
const says = (ok: boolean, what: string) => { console.log(`${ok ? "N" : "✗"} ${engine}, ${what}`); if (!ok) process.exitCode = 1; };
const FINGER = `(()=>{const m=matchMedia.bind(window);window.matchMedia=q=>/pointer: coarse/.test(q)?{matches:true}:/pointer: fine/.test(q)?{matches:false}:m(q)})()`;
const iPad = { ...TABLET, userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15", screen: { width: 820, height: 1180 }, viewport: { width: 820, height: 1180 } };
const wide = { screen: { width: 1366, height: 768 } };
const ALL: [string, "phone" | "tablet" | "computer", Record<string, unknown>][] = [...Object.entries(PHONES).map(([n, d]) => [n, "phone", d] as [string, "phone", never]), ["a tablet", "tablet", TABLET], ["an iPad", "tablet", iPad], ["a computer", "computer", { ...wide, viewport: { width: 1280, height: 640 } }], ["a narrow window", "computer", { ...wide, viewport: { width: 390, height: 640 } }]];
for (const [i, [name, kind, device]] of ALL.entries()) if (i % 2 === +half) {
  const got: Record<string, string> = {}, { isMobile, ...rest } = device, zh = i === 1, lang = zh ? "zh-CN" : "en";
  for (const w of ["before", "now"]) { site.which = w; site.hits = [];
    const dir = mkdtempSync("/tmp/dlg-"), out = `${dir}/out`, P = "print.printer_Mozilla_Save_to_PDF."; mkdirSync(out); mkdirSync(`${dir}/p/Default`, { recursive: true });
    const appState = JSON.stringify({ version: 2, recentDestinations: [{ id: "Save as PDF", origin: "local", account: "", capabilities: {}, displayName: "", extensionId: "", extensionName: "", icon: "" }], selectedDestinationId: "Save as PDF", isHeaderFooterEnabled: false });
    writeFileSync(`${dir}/p/Default/Preferences`, JSON.stringify({ printing: { print_preview_sticky_settings: { appState } }, savefile: { default_directory: out }, download: { default_directory: out, prompt_for_download: false } }));
    const ctx = engine === "chrome" ? await pw.chromium.launchPersistentContext(`${dir}/p`, { headless: false, channel: "chrome", ...device, /* or the frame would not be told of the made-up screen */ args: ["--kiosk-printing", "--disable-features=IsolateSandboxedIframes,IsolateOrigins,site-per-process", "--disable-site-isolation-trials"], ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"] })
      : engine === "firefox" ? await pw.firefox.launchPersistentContext(`${dir}/p`, { headless: true, ...rest, firefoxUserPrefs: { "print.always_print_silent": true, print_printer: "Mozilla Save to PDF", "print.print_to_file": true, "print.print_to_filename": `${out}/a.pdf`, [`${P}print_to_file`]: true, [`${P}print_to_filename`]: `${out}/a.pdf` } })
      : await (await pw.webkit.launch()).newContext(device);
    if (engine !== "chrome" && kind !== "computer") await ctx.addInitScript(FINGER);
    const p = await ctx.newPage(), address = `${site.O}/p/${zh ? "zh" : "en"}`; p.on("pageerror", (e) => says(false, `${name}: error: ${e.message}`));
    await p.goto(`${address}?key=secret#x`); const heard = kind === "phone" || w === "before" ? (await wait(5000), false) : await told(p); await wait(2500);
    const copies = await p.frames()[1].evaluate(() => document.querySelectorAll("[data-wd-paper]").length), before = site.hits.length;
    if (engine === "webkit") { // it cannot print here: what its layout for paper shows
      await p.emulateMedia({ media: "print" }); await wait(400);
      const seen = await p.evaluate(() => [...document.body.children].filter((e) => e.getClientRects().length).map((e) => e.id || e.localName).join(" ") + " | " + (document.getElementById("wd-phone")?.innerText ?? "") + " | " + document.documentElement.scrollHeight), t = seen.split(" | ");
      if (w === "now") { if (kind === "phone") says(t[0] === "wd-phone" && onlySentence([t[1]], lang, address) && !copies && +t[2] <= 844 + 100, `${name}: shows ${seen.replace(/\n/g, " ")}; ${copies} parts of a copy`); else says(/wd-frame/.test(t[0]) && !/wd-phone/.test(t[0]) && copies > 0 && heard, `${name}: shows ${t[0]}, told of ${await p.evaluate(() => document.querySelector("head style:last-of-type")?.textContent?.slice(0, 90))}`); if (i < 2) await p.screenshot({ path: `/tmp/shots/webkit-${i}.png` }); }
      got[w] = kind === "phone" ? "" : `${await p.evaluate(() => [...document.head.querySelectorAll("style")].map((s) => s.textContent).join(""))} ${kind === "tablet" ? "" : before}`.replace(/#wd-unfinished\{[^}]*\}+|@media print\{#wd-un.*?0 0\}+|margin:0;transform:none;/g, "").replace(/<style>/g, ""); await ctx.browser()!.close(); continue; }
    await Promise.race([p.evaluate(() => { setTimeout(() => print(), 0); }), wait(3000)]);
    let found = ""; for (let k = 0; k < 60 && !found; k++) { await wait(250); const f = readdirSync(out).find((x) => x.endsWith(".pdf")); if (f) { const s = statSync(`${out}/${f}`).size; await wait(700); if (s && s === statSync(`${out}/${f}`).size) found = `${out}/${f}`; } }
    await wait(1800); await Promise.race([ctx.close(), wait(3000)]); if (!found) { says(false, `${name}, ${w}: no paper came out`); continue; }
    const pics = execFileSync("pdfimages", ["-list", found], { encoding: "utf8" }).split("\n").filter((l) => / image /.test(l)).length, twice = site.hits.length - new Set(site.hits).size;
    const texts = (await sheetsOf(readFileSync(found), kind === "phone" && w === "now" ? { margin: -1 } : {})).texts, gone = lost(texts.join("").normalize("NFKC"), lang), line = `${name}, ${w}: ${texts.length} sheets, ${gone} of 210 lines lost or twice, ${pics} pictures on the paper; ${before} fetched before printing, ${site.hits.length} in all, ${twice} of them twice, ${copies} parts of a copy`;
    if (w === "before") console.log(`N ${engine}, ${line}`);
    else if (kind === "phone") says(onlySentence(texts, lang, address) && !pics && !copies && !twice, `${line}; the text: ${texts.join(" / ").slice(0, 200)}`);
    else says(!gone && heard && pics === 10, line);
    got[w] = texts.join("|").replace(/About\d;/g, "") + (kind === "tablet" ? "" : ` ${pics} ${before} ${site.hits.length}`);
    const to = `/tmp/shots/${engine}-${name.replace(/\W+/g, "-")}-${w}`; copyFileSync(found, `${to}.pdf`); execFileSync("pdftoppm", ["-r", "70", "-png", "-f", "1", "-l", "3", found, to]);
  }
  if (kind !== "phone") says(got.before === got.now, `${name}: ${engine === "webkit" ? "what the page around is told, and the pictures fetched," : "the text of each sheet (and on computers the pictures on it and those fetched)"} as before`);
}
site.close(); process.exit();
