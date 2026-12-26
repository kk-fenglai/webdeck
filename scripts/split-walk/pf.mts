// Temporary: public pages before and after the fix.  pf.mts same|themes|export|screen|free|shots|chrome|click|firefox [theme ...]   Pages are in /tmp/made/{before,now}.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Browser, Page } from "playwright-core";
import { slidesReaderCsp } from "../../apps/web/lib/slides/frame.ts";
import { pageHeaders, PRINT_AS_SHOWN } from "../../apps/web/lib/pages/frame.ts";
import { esc } from "../../packages/deck/src/index.ts";
import { SLIDES } from "./ink.mts";
import { boxes, contrast, differ, ink, sheets, type Sheet } from "./pb.mts";
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const [mode, ...rest] = process.argv.slice(2), file = (w: string, n: string) => `/tmp/made/${w}/${n}`, made = (w: string, n: string) => readFileSync(file(w, n), "utf8"), WHEN = ["before", "now"] as const;
let failed = 0; const says = (ok: boolean, what: string) => { console.log(`${ok ? "N" : "✗"} ${what}`); if (!ok) failed++; };
/** A public page: slides by theme, or a free page by the styles of its own. */
async function open(b: Pick<Browser, "newPage">, when: string, name: string, o: { fonts?: boolean; query?: string; view?: { width: number; height: number } | null } = {}): Promise<Page> {
  const free = name.startsWith("free-"), page = await b.newPage({ viewport: o.view === undefined ? { width: 1280, height: 720 } : o.view, reducedMotion: "reduce" });
  await page.addInitScript("window.__name = (f) => f");
  await page.route("**/*", (r) => { const u = new URL(r.request().url()); if (u.host === "deck" && u.pathname === "/doc") return r.fulfill({ headers: pageHeaders("http://deck"), body: made(when, `${name}.html`) }); if (u.host === "deck" && u.pathname === "/") return r.fulfill({ contentType: "text/html; charset=utf-8", headers: { "content-security-policy": free ? made(when, "wrapper-csp.txt") : slidesReaderCsp }, body: made(when, free ? "wrapper.html" : `${name}.html`) }); return o.fonts && /(^|\.)(googleapis|gstatic)\.com$/.test(u.hostname) ? r.continue() : r.abort(); });
  await page.goto(`http://deck/${o.query ?? ""}`); if (!free) await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides"));
  if (o.fonts) { await page.waitForLoadState("networkidle"); await page.frames()[1].evaluate(() => document.fonts.ready.then(() => {})); }
  await page.waitForTimeout(400); return page;
}
const paper = (p: Page, on: boolean) => p.pdf({ width: "1280px", height: "720px", preferCSSPageSize: true, printBackground: on }), bytes = (x: Uint8Array) => Buffer.from(x).toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, "");
const print = async (b: Browser, when: string, name: string, on: boolean, o = {}) => { const p = await open(b, when, name, o), s = await paper(p, on); await p.close(); return s; };
const FREE = () => readdirSync("/tmp/made/now").filter((f) => f.startsWith("free-")).map((f) => f.slice(0, -5));
mkdirSync("/tmp/shots", { recursive: true });

if (mode === "same") { // the line is the only thing that changed in what is sent
  const files = readdirSync("/tmp/made/now").filter((f) => f.endsWith(".html")); let n = 0;
  for (const f of files) { const now = made("now", f), was = made("before", f), left = now.replace(PRINT_AS_SHOWN, "").replace(esc(PRINT_AS_SHOWN), ""); if (left === was && (f === "wrapper.html" ? now === was : now !== was)) n++; else says(false, `${f}: more than the line changed`); }
  says(n === files.length && n > 10, `${n} of ${files.length} pages differ from before by the line alone (the page around a free page: by nothing)`);
}
if (mode === "themes") { const b = await pw.chromium.launch(); for (const t of rest) {
  const [bo, bt, no, nt] = await Promise.all([["before", false], ["before", true], ["now", false], ["now", true]].map(([w, on]) => print(b, w as string, `${t}-all`, on as boolean)));
  const [BO, BT, NO] = [bo, bt, no].map((x) => sheets(x, t));
  says(bytes(no) === bytes(nt), `${t}: now, not ticked and ticked: the same file`); says(differ(NO, BT) === "the same" && NO.length === SLIDES.length, `${t}: now not ticked, and before ticked, ${NO.length} sheets: ${differ(NO, BT)}`); says(differ(BO, BT) !== "the same", `${t}: before, not ticked and ticked: ${differ(BO, BT)}`);
  const p = await open(b, "now", `${t}-all`); await p.emulateMedia({ media: "print" }); const Q = await boxes(p.frames()[1] as never); await p.close();
  const low = (S: Sheet[], f: (q: (typeof Q)[number]) => boolean) => { const R = Q.filter(f).map((q) => contrast(S[q.slide], q)); return `${R.filter((r) => r < 3).length} of ${R.length} below 3, least ${Math.min(...R).toFixed(2)}`; };
  for (const [k, f] of [["text", (q) => !q.mark && !q.name.startsWith("chart")], ["words in charts", (q) => q.name.startsWith("chart text")], ["marks of charts", (q) => !!q.mark]] as [string, (q: (typeof Q)[number]) => boolean][]) console.log(`C ${t} | ${k} | before ${low(BO, f)} | now ${low(NO, f)}`);
  console.log(`I ${t} | ink before ${ink(BO).toFixed(1)} %, now ${ink(NO).toFixed(1)} %`);
} await b.close(); }
if (mode === "export") { const b = await pw.chromium.launch(); for (const t of rest) {
  const was = readFileSync(file("before", `${t}-all.pdf`)), now = readFileSync(file("now", `${t}-all.pdf`)), X = sheets(now, "x"); says(bytes(was) === bytes(now) || differ(sheets(was, "x"), X) === "the same", `${t}: the exported PDF is as before: ${bytes(was) === bytes(now) ? "the same file" : "the same picture"}`);
  const P = sheets(await print(b, "now", `${t}-all`, false, { fonts: true }), "p"), d = differ(X, P), per = X.map((s, i) => { let n = 0, x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0; for (let k = 0; k < s.px.length; k += 3) if (Math.abs(s.px[k] - P[i].px[k]) > 40 || Math.abs(s.px[k + 1] - P[i].px[k + 1]) > 40 || Math.abs(s.px[k + 2] - P[i].px[k + 2]) > 40) { n++; const x = (k / 3) % s.w, y = Math.floor(k / 3 / s.w); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { i, n, at: `${x0 / 2},${y0 / 2} to ${x1 / 2},${y1 / 2}` }; }).filter((q) => q.n).sort((a, c) => c.n - a.n);
  console.log(`N ${t}: printed now (not ticked) and the exported PDF: ${d}; by more than 40: ${differ(X, P, 40)}; most on ${per.slice(0, 3).map((q) => `sheet ${q.i + 1} (${SLIDES[q.i].kind} ${SLIDES[q.i].what}) ${q.n} at ${q.at}`).join("; ")}`);
  const fonts = (x: Uint8Array) => { const f = `${mkdtempSync("/tmp/f-")}/a.pdf`; writeFileSync(f, x); return [...new Set(execFileSync("pdffonts", [f], { encoding: "utf8" }).split("\n").slice(2).map((l) => l.split(" ")[0].replace(/^\w{6}\+/, "")).filter(Boolean))].sort().join(" "); }; console.log(`I ${t}: fonts of the PDF: ${fonts(now)} | of the paper: ${fonts(await print(b, "now", `${t}-all`, false, { fonts: true }))}`);
} await b.close(); }
if (mode === "screen") { const b = await pw.chromium.launch(); let n = 0;
  /** A picture once two in a row are the same. */
  const still = async (p: Page) => { let last = await p.screenshot(); for (let i = 0; i < 20; i++) { await p.waitForTimeout(60); const x = await p.screenshot(); if (x.equals(last)) break; last = x; } return last; };
  const take = async (when: string, name: string, m: string, view: { width: number; height: number }) => { const p = await open(b, when, name, { query: m ? `?mode=${m}` : "", view }), out: Buffer[] = []; if (name.startsWith("free")) out.push(await still(p)); else for (const i of [1, 2, 3, 4, 5, 6, 7]) { await p.frames()[1].evaluate((i) => (window as unknown as { webdeck: { go(n: number): void } }).webdeck.go(i), i); await p.waitForTimeout(150); out.push(await still(p)); } await p.close(); return out; };
  for (const name of [...rest.map((t) => `${t}-few`), ...(rest.includes("light") ? FREE() : [])]) for (const m of name.startsWith("free") ? [""] : ["web", "present", "read"]) for (const view of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    let left = [0], all = 0; for (let round = 0; round < 3 && left.length; round++) { const [a, c] = await Promise.all(WHEN.map((w) => take(w, name, m, view))); all = a.length; const bad = a.flatMap((x, i) => (x.equals(c[i]) ? [] : [i])); left = round ? left.filter((i) => bad.includes(i)) : bad; }
    n += all; if (left.length) says(false, `${name}, ${m}, ${view.width} wide: pictures ${left.map((i) => i + 1)} of ${all} differ`); }
  says(n > 0, `${n} pictures of the screen compared with before, ${rest}`); await b.close(); }
if (mode === "free") for (const [who, o] of [["headless shell", {}], ["Chrome", { channel: "chrome" }]] as const) { const b = await pw.chromium.launch(o); for (const name of FREE()) {
  const [bo, bt, no, nt] = (await Promise.all([["before", false], ["before", true], ["now", false], ["now", true]].map(([w, on]) => print(b, w as string, name, on as boolean)))).map((x) => sheets(x, "f", 96)), own = name.slice(5), I = [bo, bt, no, nt].map((s) => ink(s).toFixed(1)).join(" / ");
  const text = `${who} ${b.version()} | its own: ${own} | ink before not ticked / ticked / now not ticked / ticked: ${I} | now not ticked and before not ticked: ${differ(no, bo)} | now not ticked and now ticked: ${differ(no, nt)}`;
  if (own === "nothing" || own === "economy-in-a-layer") says(differ(no, nt) === "the same" && ink(no) > 2 * ink(bo), text); else says(differ(no, bo) === "the same", text);
} await b.close(); }
if (mode === "shots") { const b = await pw.chromium.launch(); const png = (pdf: Uint8Array) => { const d = mkdtempSync("/tmp/ps-"); writeFileSync(`${d}/a.pdf`, pdf); execFileSync("pdftoppm", ["-png", "-r", "64", `${d}/a.pdf`, `${d}/s`]); return readdirSync(d).filter((f) => f.endsWith(".png")).sort().map((f) => readFileSync(`${d}/${f}`).toString("base64")); };
  for (const t of rest) { const free = t === "free-page", n = free ? "free-nothing" : `${t}-few`, heads = ["Before", "Now", ...(free ? [] : ["The exported PDF"])], cols = [await print(b, "before", n, false, { fonts: true }), await print(b, "now", n, false, { fonts: true }), ...(free ? [] : [readFileSync(file("now", `${n}.pdf`))])].map(png), g = await b.newPage({ viewport: { width: free ? 900 : 1340, height: 800 } });
    await g.setContent(`<body style="margin:0;background:#ddd;font:600 15px sans-serif"><div style="padding:8px 12px">${t}: printed with the browser's own settings ("Background graphics" not ticked)</div><div style="display:grid;grid-template-columns:${heads.map(() => "1fr").join(" ")};gap:8px 12px;padding:0 12px 12px">${heads.map((x) => `<div>${x}</div>`).join("")}${cols[0].map((_, i) => cols.map((c) => `<img style="width:100%;display:block;border:1px solid #777" src="data:image/png;base64,${c[i]}">`).join("")).join("")}</div>`); writeFileSync(`/tmp/shots/${t}.png`, await g.screenshot({ fullPage: true })); await g.close(); says(new Set(cols.map((c) => c.length)).size === 1, `${t}: ${cols.map((c) => c.length)} sheets`); } await b.close(); }
if (mode === "chrome" || mode === "firefox") { // window.print() through the browser's own dialog, which nobody has touched
  const cases = rest.flatMap((n) => WHEN.map((w) => [w, n === "free" ? "free-nothing" : `${n}-all`] as const)), got: Record<string, Sheet[]> = {};
  for (const [w, n] of cases) { const dir = mkdtempSync("/tmp/dlg-"), out = `${dir}/out`, P = "print.printer_Mozilla_Save_to_PDF."; mkdirSync(out); mkdirSync(`${dir}/p/Default`, { recursive: true });
    const appState = JSON.stringify({ version: 2, recentDestinations: [{ id: "Save as PDF", origin: "local", account: "", capabilities: {}, displayName: "", extensionId: "", extensionName: "", icon: "" }], selectedDestinationId: "Save as PDF" });
    if (mode === "chrome") writeFileSync(`${dir}/p/Default/Preferences`, JSON.stringify({ printing: { print_preview_sticky_settings: { appState } }, savefile: { default_directory: out }, download: { default_directory: out, prompt_for_download: false } }));
    const ctx = mode === "chrome" ? await pw.chromium.launchPersistentContext(`${dir}/p`, { headless: false, channel: "chrome", args: ["--kiosk-printing"], ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"] })
      : await pw.firefox.launchPersistentContext(`${dir}/p`, { headless: true, firefoxUserPrefs: { "print.always_print_silent": true, "print_printer": "Mozilla Save to PDF", "print.print_to_file": true, "print.print_to_filename": `${out}/a.pdf`, [`${P}print_to_file`]: true, [`${P}print_to_filename`]: `${out}/a.pdf` } });
    const page = await open({ newPage: (() => ctx.newPage()) as never }, w, n); await Promise.race([page.evaluate(() => { setTimeout(() => print(), 0); }), wait(3000)]);
    let found = ""; for (let i = 0; i < 80 && !found; i++) { await wait(300); const f = readdirSync(out).find((x) => x.endsWith(".pdf")); if (f) { const s = statSync(`${out}/${f}`).size; await wait(1000); if (s && s === statSync(`${out}/${f}`).size) found = `${out}/${f}`; } }
    await Promise.race([ctx.close(), wait(4000)]); if (!found) { says(false, `${mode}, ${w}, ${n}: no paper came out`); continue; }
    got[`${w} ${n}`] = sheets(readFileSync(found), "d", 96); if (rest[0] === n.replace(/-all$/, "")) writeFileSync(`/tmp/shots/${mode}-${w}-${n}.pdf`, readFileSync(found)); }
  const b = mode === "chrome" ? await pw.chromium.launch({ channel: "chrome" }) : null; if (b) console.log(`N Chrome ${b.version()}`);
  for (const n of new Set(cases.map((c) => c[1]))) { const was = got[`before ${n}`], now = got[`now ${n}`]; if (!was || !now) continue; const ref = b && !n.startsWith("free") ? differ(now, sheets(await print(b, "now", n, true), "r", 96)) : "";
    says(ink(now) > 1.5 * ink(was) && was.length === now.length && (!ref || ref === "the same"), `${mode}, its own dialog, untouched, ${n}: ink before ${ink(was).toFixed(1)} %, now ${ink(now).toFixed(1)} %, ${was.length} and ${now.length} sheets${ref ? `; now and printed with backgrounds on: ${ref}` : ""}`); } await b?.close(); }
if (mode === "click") for (const n of ["signal-few", "free-nothing"]) for (const w of WHEN) { // the real dialog, and a click on its box
  const ctx = await pw.chromium.launchPersistentContext(mkdtempSync("/tmp/ui-"), { headless: false, channel: "chrome", viewport: null, args: ["--remote-debugging-port=9333", "--window-size=1500,950", "--window-position=0,0"], ignoreDefaultArgs: ["--disable-component-extensions-with-background-pages"] });
  const page = await open({ newPage: (() => ctx.newPage()) as never }, w, n); await Promise.race([page.evaluate(() => { setTimeout(() => print(), 0); }), wait(1500)]); await wait(4000);
  const ui = ((await (await fetch("http://127.0.0.1:9333/json/list")).json()) as { url: string; webSocketDebuggerUrl: string }[]).find((x) => x.url.startsWith("chrome://print")); if (!ui) { says(false, `${n}: no dialog`); await ctx.close(); continue; }
  const ws = new WebSocket(ui.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r)); let id = 0; const deep = `const all=(r,s)=>{const o=[...r.querySelectorAll(s)];for(const e of r.querySelectorAll('*'))if(e.shadowRoot)o.push(...all(e.shadowRoot,s));return o};`;
  const run = (e: string) => new Promise<unknown>((r) => { const k = ++id; ws.addEventListener("message", (m: MessageEvent) => { const d = JSON.parse(m.data); if (d.id === k) r(d.result?.result?.value); }); ws.send(JSON.stringify({ id: k, method: "Runtime.evaluate", params: { expression: `(()=>{${deep}${e}})()`, returnByValue: true } })); });
  const state = () => run("return String(all(document,'#cssBackground')[0]?.checked)"), shot = (s: string) => { const f = `/tmp/shots/chrome-dialog-${n}-${w}-${s}.png`; execFileSync("import", ["-window", "root", f]); const ppm = `${mkdtempSync("/tmp/t-")}/a.ppm`; execFileSync("convert", [f, "-crop", "600x650+250+90", "+repage", ppm]); const x = readFileSync(ppm).subarray(15); let q = 0; for (const v of x) q += 255 - v; return (100 * q) / x.length / 255; };
  await run("all(document,'print-preview-more-settings')[0]?.shadowRoot.querySelector('#label,div')?.click()"); await wait(800); const s0 = await state(), a = shot("opened"); await run("all(document,'#cssBackground')[0]?.click()"); await wait(4000); const s1 = await state(), c = shot("ticked");
  says(s0 === "false" && s1 === "true" && Math.abs(a - c) < 0.5, `Chrome's dialog, ${n}, ${w}: ticked ${s0}: ${a.toFixed(1)} % ink in the preview, ticked ${s1}: ${c.toFixed(1)} %`); ws.close(); await Promise.race([ctx.close(), wait(3000)]); }
/** Where two prints differ. */
const spot = (a: Sheet[], b: Sheet[]) => a.map((s, i) => { let n = 0, x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0; for (let k = 0; k < s.px.length; k++) if (s.px[k] !== b[i].px[k]) { n++; const x = Math.floor(k / 3) % s.w, y = Math.floor(k / 3 / s.w); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return n ? `sheet ${i + 1} (${SLIDES[i].kind} ${SLIDES[i].what}) ${n} values, ${x0},${y0} to ${x1},${y1} of ${s.w}` : ""; }).filter(Boolean).join("; ") || "the same";
if (mode === "again-export") for (const t of rest) { const R = ["before", "now"].flatMap((w) => [1, 2, 3, 4].map((i) => [`${w} ${i}`, readFileSync(`/tmp/made/${w}${i}/${t}-all.pdf`)] as const)), first = sheets(R[0][1], "a"); for (const [k, x] of R.slice(1)) console.log(`N ${t}, export: ${k} and before 1: ${bytes(x) === bytes(R[0][1]) ? "the same file" : spot(first, sheets(x, "b"))}`); }
if (mode === "again-chrome") for (const t of rest) { const S: [string, Sheet[]][] = []; const h = await pw.chromium.launch({ channel: "chrome" }), head = await pw.chromium.launch({ channel: "chrome", headless: false });
  for (const i of [1, 2, 3]) { S.push([`headless ${i}`, sheets(await print(h, "now", `${t}-all`, true), "a", 96)]); S.push([`with a window ${i}`, sheets(await print(head, "now", `${t}-all`, true), "a", 96)]); S.push([`headless, before, slides' colours off ${i}`, sheets(await print(h, "before", `${t}-all`, false), "a", 96)]); }
  for (const [k, x] of S.slice(1)) if (!k.includes("before")) console.log(`N ${t}: ${k} and headless 1: ${spot(S[0][1], x)}`); const B = S.filter(([k]) => k.includes("before")); for (const [k, x] of B.slice(1)) console.log(`N ${t}: ${k} and the first of them: ${spot(B[0][1], x)}`); }
process.exit(failed ? 1 : 0);
