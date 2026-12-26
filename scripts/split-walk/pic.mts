// Temporary: the pictures on the paper of a free page, printed through Chrome's own dialog.  pic.mts <phone|computer|devices|samples>
import { execFileSync } from "node:child_process"; import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, copyFileSync, writeFileSync } from "node:fs"; import { createRequire } from "node:module"; import { createServer } from "node:http"; import { crc32, deflateSync } from "node:zlib";
import * as now from "../../apps/web/lib/pages/frame.ts"; import { sheetsOf, told } from "../verify-fit-free.ts";
const V: Record<string, typeof now> = { before: await import("/tmp/base/apps/web/lib/pages/frame.ts"), now };
const pw = createRequire(new URL("../../apps/web/package.json", import.meta.url))("playwright-core") as typeof import("playwright-core"), wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), [mode] = process.argv.slice(2);
const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, c]); };
const png = (i: number) => { const h = Buffer.alloc(13), w = 400, t = 300 + i; h.writeUInt32BE(w); h.writeUInt32BE(t, 4); h[8] = 8; h[9] = 2; const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { row[1 + x * 3] = 200; row[2 + x * 3] = (x + i * 20) % 256; row[3 + x * 3] = 20 * i; } return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", h), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: t }, () => row)))), chunk("IEND", Buffer.alloc(0))]); };
const SIZED = 'loading="lazy" width="400" height="300"', words = (i: number) => `<p>w${i}; ordered goods leave the factory in time</p>`, WORDS = 210;
const ten = (a: string) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${Array.from({ length: 10 }, (_, i) => Array.from({ length: WORDS / 10 }, (_, k) => words(i * 21 + k)).join("") + `<img ${a} alt="About ${i};" src="/img/${i}.png">`).join("")}</body></html>`;
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, TABLET = { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
// none 1, touch 2, mouse 4; cannot hover 1, can 2
const says = (pointer: number, hover: number) => ["--touch-events=enabled", `--blink-settings=primaryPointerType=${pointer},availablePointerTypes=6,primaryHoverType=${hover},availableHoverTypes=3`];
type Case = { name: string; view: object; args?: string[]; lazy: string; html?: string; save?: string };
const CASES: Record<string, Case[]> = {
  phone: ["", SIZED, 'loading="lazy"'].map((lazy) => ({ name: "phone", view: PHONE, lazy })),
  computer: ["", SIZED, 'loading="lazy"'].map((lazy) => ({ name: "computer", view: { viewport: { width: 1280, height: 720 } }, lazy })),
  devices: [{ name: "phone, 390, touch", view: PHONE }, { name: "tablet, 820, touch", view: TABLET }, { name: "tablet with a mouse, says mouse first", view: { viewport: TABLET.viewport }, args: says(4, 2) }, { name: "tablet with a mouse, says touch first", view: { viewport: TABLET.viewport }, args: says(2, 1) }, { name: "laptop with a touch screen", view: { viewport: { width: 1280, height: 720 } }, args: says(4, 2) }, { name: "narrow window, 390, mouse", view: { viewport: { width: 390, height: 844 } } }].map((c) => ({ ...c, lazy: SIZED })),
  samples: ["en", "zh-CN"].map((lang) => ({ name: `samples ${lang}`, view: PHONE, lazy: "", save: lang, html: `<!doctype html><html lang="${lang}"><body><h2>1. alt="A red box from the factory"</h2><img alt="A red box from the factory" width="400" height="200" src="/img/1.png"><h2>2. no alt</h2><img width="400" height="200" src="/img/2.png"><h2>3. alt="" (decoration)</h2><img alt="" width="400" height="200" src="/img/3.png"><h2>4. very small, 24 x 24</h2><img alt="A small sign" width="24" height="24" src="/img/4.png"><p>end</p></body></html>` })),
};
let hits = 0, source = "", which = "now"; const delay = 1500;
const server = createServer((q, r) => { const O = `http://127.0.0.1:${(server.address() as { port: number }).port}`, u = q.url!, v = V[which];
  if (u === "/") r.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": v.wrapperCsp(O) }).end(v.frameWrapper({ title: "x", lang: "en", src: `${O}/doc` }));
  else if (u === "/doc") r.writeHead(200, v.pageHeaders(O)).end(v.pageDocument(source, () => null, { badges: false }));
  else if (/^\/img/.test(u)) { hits++; setTimeout(() => r.writeHead(200, { "content-type": "image/png", "cache-control": "private, max-age=9999" }).end(png(+/(\d+)/.exec(u)![1])), delay); } else r.writeHead(404).end(); });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); const O = `http://127.0.0.1:${(server.address() as { port: number }).port}`; mkdirSync("/tmp/shots", { recursive: true });
for (const c of CASES[mode]) for (which of c.save ? ["now"] : ["before", "now"]) {
  source = c.html ?? ten(c.lazy); hits = 0; const by = [0, 0], dir = mkdtempSync("/tmp/dlg-"), out = `${dir}/out`; mkdirSync(out); mkdirSync(`${dir}/p/Default`, { recursive: true });
  const appState = JSON.stringify({ version: 2, recentDestinations: [{ id: "Save as PDF", origin: "local", account: "", capabilities: {}, displayName: "", extensionId: "", extensionName: "", icon: "" }], selectedDestinationId: "Save as PDF", isHeaderFooterEnabled: false });
  writeFileSync(`${dir}/p/Default/Preferences`, JSON.stringify({ printing: { print_preview_sticky_settings: { appState } }, savefile: { default_directory: out }, download: { default_directory: out, prompt_for_download: false } }));
  const ctx = await pw.chromium.launchPersistentContext(`${dir}/p`, { headless: false, channel: "chrome", ...c.view, args: ["--kiosk-printing", ...(c.args ?? [])], ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages"] });
  const p = ctx.pages()[0] ?? (await ctx.newPage()); p.on("pageerror", (e) => console.log(`✗ error: ${e.stack?.slice(0, 300)}`)); p.on("request", (r) => { if (r.url().includes("/img/")) by[r.frame().parentFrame()?.parentFrame() ? 1 : 0]++; });
  await p.goto(`${O}/`); const ok = which === "before" || (await told(p)); await wait(3500);
  const media = await p.frames()[1].evaluate(`["(hover: hover) and (pointer: fine)","(any-pointer: coarse)","(any-pointer: fine)"].map(q=>matchMedia(q).matches).join(" ")+", touch points "+navigator.maxTouchPoints`), name = `${c.name}, ${c.lazy || "plain"}, ${which}`;
  console.log(`N ${name}: mouse first, any touch, any mouse: ${media}; without printing the page asked for ${by[0]}, the copy for ${by[1]}, the server saw ${hits}`);
  if (which === "before") { await Promise.race([ctx.close(), wait(3000)]); continue; }
  if (!ok) { console.log(`✗ ${name}: no copy`); process.exitCode = 1; }
  const seen = new Set<string>(), lines: string[] = [];
  for (const time of ["first", "second"]) {
    await Promise.race([p.evaluate(() => { setTimeout(() => print(), 0); }), wait(3000)]);
    let found = ""; for (let i = 0; i < 60 && !found; i++) { await wait(250); const f = readdirSync(out).find((x) => x.endsWith(".pdf") && !seen.has(x)); if (f) { const s = statSync(`${out}/${f}`).size; await wait(700); if (s && s === statSync(`${out}/${f}`).size) { found = `${out}/${f}`; seen.add(f); } } }
    if (!found) { console.log(`✗ ${name}, ${time} print: NO PAPER`); process.exitCode = 1; break; }
    const pics = execFileSync("pdfimages", ["-list", found], { encoding: "utf8" }).split("\n").filter((l) => / image /.test(l)).length, sheets = (await sheetsOf(readFileSync(found))).texts, all = sheets.join(""), lost = c.html ? 0 : Array.from({ length: WORDS }, (_, i) => all.split(`w${i};orderedgoodsleavethefactoryintime`).length - 1).filter((n) => n !== 1).length;
    const where = sheets.map((t) => (t.match(/w\d+;/g) ?? []).length).join("+"); lines.push(where); if (lost) process.exitCode = 1;
    console.log(`${lost ? "✗" : "N"} ${name}, ${time} print: ${pics} pictures, ${(all.match(/About\d;/g) ?? []).length} descriptions, ${lost} of ${WORDS} lines lost or twice, ${sheets.length} sheets, lines on each ${where}${c.html ? `; text: ${all}` : ""}; the server saw ${hits}`);
    const to = `/tmp/shots/pic-${name.replace(/[^a-z0-9]+/gi, "-")}-${time}`; copyFileSync(found, `${to}.pdf`); execFileSync("pdftoppm", ["-r", "60", "-png", "-f", "1", "-l", "2", found, to]); await wait(delay + 1500);
  }
  if (lines[0] !== lines[1]) console.log(`N ${name}: the second paper is laid out otherwise`);
  await Promise.race([ctx.close(), wait(3000)]); }
server.close(); process.exit();
