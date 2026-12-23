// What must work the same before and after. Run on both trees.
import { base, check, database, done, launch, note, plan, seed, shots, signIn, slides, which } from "./lib.mjs";
plan(31); const b = await launch(), sql = await database();
/** What the site stored about visits to a link since now: [{vid, src, mode, dl, em, ev}] */
const beacons = (slug) => { const from = new Date(); return async () => { await new Promise((r) => setTimeout(r, 500)); const v = (await sql.query("select v.id, r.vid, v.source as src, v.mode, v.deck_lang as dl, r.email as em, v.total_dwell_ms as dwell, v.max_scroll as sc, r.visits from visits v join visitors r on r.id=v.visitor_id join publications p on p.id=v.publication_id where p.slug=$1 and v.started_at >= $2 order by v.started_at", [slug, from])).rows; for (const x of v) x.ev = (await sql.query("select type as t, slide as s, dwell_ms as d, payload from events where visit_id=$1 order by ts, id", [x.id])).rows.map((e) => ({ ...e, a: e.payload?.a, sc: e.payload?.sc })); return v; }; };
const evs = (all) => all.flatMap((x) => x.ev).map((e) => `${e.t}${e.s ?? ""}${e.a ? ":" + e.a : ""}`);
const errors = []; const watch = (p, n) => { p.on("console", (m) => { if (m.type() === "error") errors.push(`${n}: ${m.text().slice(0, 200)}`); }); p.on("pageerror", (e) => errors.push(`${n}: ${e.message}`)); };
const url = `/p/${seed.plain.slug}`;
{ // a reader, twice
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" });
  let vid;
  for (const n of ["first", "second"]) {
    const p = await ctx.newPage(); watch(p, "reader"); const look = beacons(seed.plain.slug);
    await p.goto(`${base}${url}?s=qr`); const f = await slides(p); await p.waitForTimeout(1500);
    await p.keyboard.press("PageDown"); await p.waitForTimeout(900);
    const moved = await f.evaluate(() => scrollY); check(`${n} visit: keys scroll without a click`, moved > 100, moved);
    await f.evaluate(() => webdeck.go(3)); await p.waitForTimeout(1500);
    check(`${n} visit: address follows the slide`, p.url().endsWith("#/3"), p.url().split("/p/")[1].replace(/^\w+/, "…"));
    if (n === "first") { const [pop] = await Promise.all([ctx.waitForEvent("page", { timeout: 3000 }).catch(() => null), f.evaluate(() => webdeck.go(1)).then(() => f.locator('a[href*="wa.me"]').click({ noWaitAfter: true, timeout: 5000 }).catch((e) => note("click", e.message.split("\n")[0])))]); note("outside link opens in", pop ? "a new tab" : "the same tab"); await pop?.close(); if (which === "old") await p.waitForTimeout(500); }
    await p.close({ runBeforeUnload: false }); await new Promise((r) => setTimeout(r, 400));
    const all = await look();
    note(`${n} visit events`, evs(all)); note("dwell", all.flatMap((x) => x.ev).filter((e) => e.t === "leave").map((e) => [e.s, Math.round(e.d / 100) / 10, e.sc]));
    note("sent as", { src: all[0]?.src, mode: all[0]?.mode, dl: all[0]?.dl, visits: all[0]?.visits, dwell: all[0]?.dwell, sc: all[0]?.sc });
    if (vid) check("the second visit is the same visitor", vid === all[0]?.vid); vid = all[0]?.vid;
    if (n === "first") check("a click is recorded", evs(all).includes("click:whatsapp"));
  }
  await ctx.close();
}
{ // addresses, keys, languages, links in the page
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" }); const p = await ctx.newPage(); watch(p, "nav");
  await p.goto(`${base}${url}#/3`); let f = await slides(p); await p.waitForTimeout(600);
  check("#/3 opens on slide 3", (await f.evaluate(() => webdeck.index)) === 3);
  await p.evaluate(() => { location.hash = "#/2"; }); await p.waitForTimeout(500); check("typing #/2 goes to slide 2", (await f.evaluate(() => webdeck.index)) === 2);
  await f.evaluate(() => webdeck.go(1)); await p.waitForTimeout(300); await f.locator('a[href="#/3"]').click(); await p.waitForTimeout(900); check("a #/3 link in a slide goes there", (await f.evaluate(() => webdeck.index)) === 3 && p.url().endsWith("#/3"));
  await p.keyboard.press("m"); await p.waitForTimeout(300); check("M presents", (await f.evaluate(() => webdeck.mode)) === "present");
  const at = await f.evaluate(() => webdeck.index); await p.keyboard.press("ArrowLeft"); await p.waitForTimeout(200); check("arrows turn pages", (await f.evaluate(() => webdeck.index)) === at - 1 && p.url().endsWith(`#/${at - 1}`));
  await p.keyboard.press("n"); check("N shows notes", await f.evaluate(() => document.body.classList.contains("wd-show-notes")));
  await p.keyboard.press("f"); await p.waitForTimeout(600); check("F goes fullscreen", await f.evaluate(() => !!document.fullscreenElement)); await p.keyboard.press("f"); await p.waitForTimeout(400); check("F leaves it", await f.evaluate(() => !document.fullscreenElement));
  await f.locator(".wd-counter button").click(); await p.waitForTimeout(300); check("the button goes back to the page", (await f.evaluate(() => webdeck.mode)) === "web");
  await p.goto(`${base}${url}?mode=present`); f = await slides(p); await p.waitForTimeout(400); check("?mode=present presents", (await f.evaluate(() => webdeck.mode)) === "present");
  await p.goto(`${base}${url}`); f = await slides(p); await f.locator("#wd-lang a", { hasText: "DE" }).click(); await p.waitForURL(/lang=de/); f = await slides(p);
  check("the switcher opens German and marks it", (await f.locator("h1").first().textContent()).includes("Isolierflaschen") && (await f.locator('#wd-lang a[aria-pressed="true"]').textContent()) === "DE");
  check("the choice is kept in the cookie", (await ctx.cookies(`${base}${url}`)).some((c) => c.name.startsWith("wd_l_") && c.value === "de"));
  await p.goto(`${base}${url}`); f = await slides(p); check("and counts on the next visit", (await f.locator("h1").first().textContent()).includes("Isolierflaschen"));
  note("title", await p.title()); note("share meta", await p.evaluate(() => [...document.head.querySelectorAll("meta[property],meta[name=description]")].map((m) => m.content.replace(/\/p\/\w+/, "/p/…"))));
  const pdf = await p.pdf({ preferCSSPageSize: true, printBackground: true }); (await import("node:fs")).writeFileSync(`${shots}/print.pdf`, pdf); note("printed", `${pdf.length} bytes`);
  await ctx.close();
}
{ // phone
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "en-US" }); const p = await ctx.newPage(); watch(p, "phone");
  await p.goto(`${base}${url}`); const f = await slides(p); const cdp = await ctx.newCDPSession(p);
  await cdp.send("Input.synthesizeScrollGesture", { x: 190, y: 600, yDistance: -500, speed: 1500 }); await p.waitForTimeout(500); check("a finger scrolls the page", (await f.evaluate(() => scrollY)) > 200);
  check("nothing is wider than the phone", (await f.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 1);
  await f.evaluate(() => webdeck.setMode("present")); await p.waitForTimeout(200); const i = await f.evaluate(() => webdeck.index);
  await cdp.send("Input.synthesizeScrollGesture", { x: 300, y: 420, xDistance: -200, speed: 1500 }).catch(() => {}); await p.waitForTimeout(400); note("swipe while presenting", [i, await f.evaluate(() => webdeck.index)]);
  await ctx.close();
}
{ // gates
  const ctx = await b.newContext({ locale: "en-US" }); const p = await ctx.newPage(); watch(p, "gate");
  await p.goto(`${base}/p/${seed.password.slug}`); await p.locator("input[name=password]").fill("wrong"); await p.locator("button").click(); await p.waitForURL(/e=pw/); check("a wrong password is refused", await p.locator("input[name=password]").count() === 1);
  await p.locator("input[name=password]").fill("open-it-1"); await p.locator("button").click(); await slides(p); check("the right one opens the slides", true);
  const look = beacons(seed.email.slug); await p.goto(`${base}/p/${seed.email.slug}`); await p.locator("input[name=email]").fill("reader@example.com"); await p.locator("button").click(); const f = await slides(p); await p.waitForTimeout(4600);
  check("the email goes with the visit", (await look())[0]?.em === "reader@example.com"); note("email visible to the slides' document", await f.evaluate(() => document.documentElement.outerHTML.includes("reader@example.com")));
  for (const [k, s] of [["expired", 410], ["revoked", 410]]) check(`${k} link answers ${s}`, (await p.goto(`${base}/p/${seed[k].slug}`)).status() === s);
  await ctx.close();
}
{ // signed in
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-US" }); await signIn(ctx);
  const p = await ctx.newPage(); watch(p, "owner"); const look = beacons(seed.plain.slug); await p.goto(`${base}${url}`); const f = await slides(p); await f.evaluate(() => webdeck.go(2)); await p.waitForTimeout(4600); check("the owner's own look is not counted", (await look()).length === 0);
  watch(p, "present"); await p.goto(`${base}/api/decks/${seed.plain.id}/preview?mode=present`); let d = await slides(p); await p.keyboard.press("ArrowRight"); await p.waitForTimeout(200); check("presenting: arrows, address", (await d.evaluate(() => webdeck.index)) === 2 && p.url().endsWith("#/2"));
  await p.keyboard.press("f"); await p.waitForTimeout(600); check("presenting: fullscreen", await d.evaluate(() => !!document.fullscreenElement)); await p.keyboard.press("f");
  await p.goto(`${base}/api/decks/${seed.plain.id}/preview#/3`); d = await slides(p); check("preview: #/3", (await d.evaluate(() => webdeck.index)) === 3);
  const file = await ctx.request.get(`${base}/api/decks/${seed.plain.id}/preview?download=1`); check("download is an attachment", /^attachment/.test(file.headers()["content-disposition"]), file.headers()["content-type"]); (await import("node:fs")).writeFileSync(`${shots}/download.html`, await file.body());
  for (const n of ["real.pdf", "photo.png", "list.csv"]) { const r = await ctx.request.get(`${base}/api/files/${seed.files[n]}`); note(n, [r.headers()["content-type"], r.headers()["content-disposition"].split(";")[0]]); }
  // free page with questions
  const errs = errors.length; const q = await ctx.newPage(); watch(q, "free page"); await q.goto(`${base}/p/${seed.page.slug}`); const pf = q.frames()[1]; await pf.waitForSelector("fieldset"); await pf.locator("input[value=yes]").check(); await pf.getByRole("textbox").fill("Ann"); await pf.getByRole("button").click(); await q.waitForTimeout(1200); note("free page answers", (await pf.locator("[role=status]").textContent()));
  note("free page html", (await (await ctx.request.get(`${base}/p/${seed.page.slug}`)).text()).replace(/doc\/[\w.-]+/, "doc/…").replace(/<script data-webdeck-tracker>[\s\S]*?<\/script>/, "").length);
  await ctx.close();
}
console.log("console errors:", JSON.stringify([...new Set(errors)], null, 1));
await sql.end(); await done(b);
