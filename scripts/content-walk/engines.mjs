// One reader's visit and one edit in WebKit and Firefox, and what the content can reach there. Run on both trees.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { base, check, done, kept, launch, note, plan, seed, signIn, slides, W } from "./lib.mjs";
plan(31);
for (const engine of ["webkit", "firefox"]) {
  const b = await launch(engine), c = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" }), p = await c.newPage(), errs = new Set(); let sent = 0;
  p.on("pageerror", (e) => errs.add(e.message.slice(0, 200))); p.on("console", (m) => { if (m.type() === "error") errs.add(m.text().slice(0, 200)); });
  p.on("request", (r) => { if (r.url().endsWith("/api/t")) sent++; });
  const full = (d) => d.evaluate(() => !!(document.fullscreenElement || document.webkitFullscreenElement));
  const ok = (n, v, d) => check(`${engine}: ${n}`, v, d), at = (f) => f.evaluate(() => webdeck.index);
  await p.goto(`${base}/p/${seed.plain.slug}#/3`); let f = await slides(p); await p.waitForTimeout(800);
  ok("#/3 opens slide 3", (await at(f)) === 3);
  await f.evaluate(() => webdeck.go(2)); await p.waitForTimeout(500); ok("the address follows", p.url().endsWith("#/2"));
  await p.keyboard.press("m"); await p.waitForTimeout(400); ok("keys work without a click", (await f.evaluate(() => webdeck.mode)) === "present");
  await p.keyboard.press("ArrowLeft"); await p.waitForTimeout(400); ok("an arrow turns the page", (await at(f)) === 1);
  await p.keyboard.press("f"); await p.waitForTimeout(700); ok("F goes fullscreen", await full(f)); await p.keyboard.press("f"); await p.keyboard.press("m"); await p.waitForTimeout(400);
  await f.locator('a[href="#/3"]').click(); await p.waitForTimeout(900); ok("a #/3 link goes there", (await at(f)) === 3);
  await f.locator("#wd-lang a", { hasText: "DE" }).click(); await p.waitForURL(/lang=de/); f = await slides(p); ok("the language switches", (await f.locator("h1").first().textContent()).includes("Isolier"));
  await p.waitForTimeout(4500); ok("the visit is sent", sent > 0, sent);
  await signIn(c);
  const mark = async (name, url) => {
    await p.goto(base + url); const d = await slides(p); await d.waitForFunction(() => document.documentElement.dataset.mark, null, { timeout: 5000 }).catch(() => {});
    const m = JSON.parse((await d.evaluate(() => document.documentElement.dataset.mark)) ?? "null");
    kept(`${engine}: ${name}: the content runs apart from the account`, m?.origin === "null" && m.storage === "denied" && m.session === "blocked", !!m && (m.origin === base || /READ/.test(m.session)), m ?? "no content script ran"); return d;
  };
  await mark("public link", `/p/${seed.evil.slug}`); await mark("link of the first version", `/p/${seed.old.slug}`);
  ok("the preview opens on slide 2", (await at(await mark("preview", `/api/decks/${seed.evil.id}/preview#/2`))) === 2);
  await p.goto(`${base}/api/decks/${seed.plain.id}/preview?mode=present`); f = await slides(p); await p.waitForTimeout(500); await p.keyboard.press("f"); await p.waitForTimeout(700); ok("F goes fullscreen while presenting", await full(f)); await p.keyboard.press("f"); await p.waitForTimeout(300);
  await p.goto(`${base}/slides/${seed.evil.id}`); f = await (await p.waitForSelector("iframe[title=preview]")).contentFrame(); await f.waitForFunction(() => !!window.webdeck); await p.waitForTimeout(1500);
  const ran = await f.evaluate(() => ["mark", "onerror", "svg", "fake"].filter((k) => k in document.documentElement.dataset));
  kept(`${engine}: studio: scripts in the content do not run`, !ran.length, ran.includes("mark"), { ran });
  await f.locator("p[data-wd-at]", { hasText: "Plain text" }).click(); await p.keyboard.press("End"); await p.keyboard.type(" typed"); await p.waitForTimeout(400); ok("typing in the studio", (await f.locator(".wd-deck").innerText()).includes("typed"));
  note(`${engine}: page errors`, [...errs]); await b.close();
}
{ // an uploaded PDF in Firefox's viewer, with the headers the site sends and with a sandbox added to them
  const pdf = readFileSync(`${W}/sample.pdf`);
  const h = createServer((r, res) => { res.writeHead(200, { "content-type": "application/pdf", "content-disposition": "inline", "x-content-type-options": "nosniff", ...(r.url.includes("sandbox") ? { "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}) }); res.end(pdf); });
  await new Promise((r) => h.listen(3178, "127.0.0.1", r));
  const b = await launch("firefox", { firefoxUserPrefs: { "pdfjs.disabled": false, "browser.download.open_pdf_attachments_inline": true, "browser.helperApps.showOpenOptionForPdfJS": true } });
  for (const k of ["none", "sandbox"]) {
    const p = await (await b.newContext()).newPage(); let pages;
    try { await p.goto(`http://127.0.0.1:3178/${k}`); await p.waitForTimeout(3000); pages = await p.evaluate(() => document.querySelectorAll(".page").length); } catch (e) { pages = e.message.split("\n")[0]; }
    if (k === "none") check("firefox shows an uploaded PDF, with the headers the site sends", pages === 2, pages); else note("firefox, the same PDF with a sandbox header: pages", pages);
  }
  h.close(); await done(b);
}
