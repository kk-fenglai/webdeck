// Temporary: window.print() in a real browser, through its own print dialog, saved as a PDF; against printBackground true and false.  pb-dialog.mts chrome|chromium|firefox
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { SLIDES } from "./ink.mts";
import { differ, EXACT, ink, open, paper, publicPage, sheets, type Sheet } from "./pb.mts";
import { freePage } from "./pb-free.mts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), which = process.argv[2], MD = SLIDES.map((s) => s.md).join("\n\n---\n\n"), t = "signal", wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The company policy that sets how the box stands when the dialog opens. The dialog's own memory is not read with --kiosk-printing. */
const policy = (ticked?: boolean) => { for (const d of ["/etc/opt/chrome", "/etc/chromium", "/etc/opt/chrome_for_testing"]) execFileSync("sudo", ["sh", "-c", `mkdir -p ${d}/policies/managed; ${ticked === undefined ? `rm -f ${d}/policies/managed/pb.json` : `echo '{"PrintingBackgroundGraphicsDefault":"${ticked ? "enabled" : "disabled"}"}' > ${d}/policies/managed/pb.json`}`]); };
async function dialog(html: string, name: string, ticked?: boolean): Promise<Sheet[] | null> {
  if (which !== "firefox") policy(ticked);
  const dir = mkdtempSync(`/tmp/dlg-${name}-`), out = `${dir}/out`, file = `${out}/a.pdf`; mkdirSync(out); let ctx;
  if (which === "firefox") {
    const P = "print.printer_Mozilla_Save_to_PDF.";
    ctx = await pw.firefox.launchPersistentContext(`${dir}/p`, { headless: true, viewport: { width: 1280, height: 720 }, firefoxUserPrefs: { "print.always_print_silent": true, "print_printer": "Mozilla Save to PDF", "print.print_to_file": true, "print.print_to_filename": file, [`${P}print_to_file`]: true, [`${P}print_to_filename`]: file, ...(ticked === undefined ? {} : { [`${P}print_bgcolor`]: ticked, [`${P}print_bgimages`]: ticked }) } });
  } else {
    mkdirSync(`${dir}/p/Default`, { recursive: true });
    const appState = JSON.stringify({ version: 2, recentDestinations: [{ id: "Save as PDF", origin: "local", account: "", capabilities: {}, displayName: "", extensionId: "", extensionName: "", icon: "" }], selectedDestinationId: "Save as PDF", });
    writeFileSync(`${dir}/p/Default/Preferences`, JSON.stringify({ printing: { print_preview_sticky_settings: { appState } }, savefile: { default_directory: out }, download: { default_directory: out, prompt_for_download: false } }));
    ctx = await pw.chromium.launchPersistentContext(`${dir}/p`, { headless: false, ...(which === "chrome" ? { channel: "chrome" } : {}), viewport: { width: 1280, height: 720 }, args: ["--kiosk-printing"], ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"] });
  }
  if (!name.includes("default-again")) console.log(`N ${which} ${ctx.browser()?.version() ?? ""}`);
  const { page } = await open(ctx as never, html); await page.waitForTimeout(500);
  await Promise.race([page.evaluate(() => { setTimeout(() => print(), 0); }), wait(3000)]);
  let found = ""; for (let i = 0; i < 80 && !found; i++) { await wait(500); const all = readdirSync(out).filter((x) => x.endsWith(".pdf")); if (all.length) { const p = `${out}/${all[0]}`, n = statSync(p).size; await wait(1500); if (n && n === statSync(p).size) found = p; } }
  await Promise.race([ctx.close(), wait(5000)]);
  if (!found || !existsSync(found)) { console.log(`✗ ${which}, ${name}: no paper came out`); return null; }
  writeFileSync(`/tmp/shots/${which}-dialog-${name}.pdf`, readFileSync(found)); return sheets(readFileSync(found), "d");
}
mkdirSync("/tmp/shots", { recursive: true });
const plain = publicPage(MD, t), line = publicPage(MD, t, "slides");
const D = { untouched: await dialog(plain, "untouched"), unticked: await dialog(plain, "unticked", false), ticked: await dialog(plain, "ticked", true), "line, unticked": await dialog(line, "line-unticked", false) };
const say = (a: string, b: string, x: Sheet[] | null, y: Sheet[] | null) => { const d = x && y ? differ(x, y) : "missing", far = x && y ? differ(x, y, 40) : ""; console.log(`N ${which} ${t}: ${a} and ${b}: ${d}${d === "the same" ? "" : `; by more than 40: ${far}`}`); };
for (const [k, v] of Object.entries(D)) if (v) console.log(`I ${which}: ${k}: ${v.length} sheets of ${v[0].w} x ${v[0].h}, ink ${ink(v).toFixed(1)} %`);
say("dialog untouched", "dialog unticked", D.untouched, D.unticked); say("dialog line, unticked", "dialog ticked", D["line, unticked"], D.ticked); say("dialog untouched", "dialog ticked", D.untouched, D.ticked);
if (which !== "firefox") {
  const b = await pw.chromium.launch(which === "chrome" ? { channel: "chrome" } : {}), take = async (h: string, on: boolean) => { const o = await open(b, h), s = sheets(await paper(o.page, on), "p"); await o.page.close(); return s; };
  const off = await take(plain, false), on = await take(plain, true); await b.close();
  say("dialog untouched", "printBackground: false", D.untouched, off); say("dialog ticked", "printBackground: true", D.ticked, on); say("dialog line, unticked", "printBackground: true", D["line, unticked"], on);
}
if (which === "chrome") {
  policy(); const { frameWrapper } = await import("../../apps/web/lib/pages/frame.ts");
  const doc = freePage().replaceAll("&", "&amp;").replaceAll('"', "&quot;"), html = frameWrapper({ title: "x", lang: "en", src: "about:blank" }).replace('src="about:blank"', `srcdoc="${doc}"`).replace("</head>", "<script>document.documentElement.style.setProperty('--wd-slides',1)</script></head>");
  const s = await dialog(html, "free"); console.log(`N ${which}, a free page of four parts: ${s?.length} sheet(s), words: ${s && execFileSync("pdftotext", ["/tmp/shots/chrome-dialog-free.pdf", "-"], { encoding: "utf8" }).match(/Part \d/g)}`);
}
void EXACT;
process.exit(D.untouched && D.ticked ? 0 : 1);
