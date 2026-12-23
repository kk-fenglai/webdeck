// A mail link clicked again and again: does the page around the slides hear of every click, and does the page stay?
// "first paint" clicks in the frame in which the link is first drawn, "at once" as soon as the browser is asked to, "ready"
// after the slides have started. Both are written down with times.
import { base, check, done, launch, note, plan, seed, slides, which } from "./lib.mjs";
plan(which === "new" ? 25 : 0);
const ENGINES = which === "new" ? { webkit: [["first paint", 2], ["at once", 6], ["ready", 6], ["phone", 3]], chromium: [["first paint", 2], ["at once", 2]], firefox: [["first paint", 2], ["at once", 2]] } : { webkit: [["ready", 6]] };
for (const [engine, kinds] of Object.entries(ENGINES)) {
  const b = await launch(engine);
  for (const [kind, times] of kinds) for (let i = 0; i < times; i++) {
    const c = await b.newContext({ locale: "en-US", ...(kind === "phone" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 900 } }) });
    const p = await c.newPage(), heard = []; let sent = 0;
    await p.exposeBinding("heard", (_, m) => { heard.push(m); });
    // in every document: when the link is first drawn, when the slides report for the first time, and what the page around hears
    await p.addInitScript((click) => {
      // WebKit under Playwright runs this again in the same document after a mail link; a document loaded anew would not have the mark
      if (self.walked) return; self.walked = true;
      if (parent === self) return addEventListener("message", (e) => { const t = e.data?.type; if (t === "wd:app" || t === "wd:click" || t === "wd:drawn" || (t === "wd:state" && !self.told)) { if (t === "wd:state") self.told = true; self.heard({ t, at: Math.round(performance.now()) }); } });
      const see = () => { const a = document.querySelector('a[href^="mailto:"]'); if (a?.getClientRects().length) { parent.postMessage({ type: "wd:drawn" }, "*"); if (click) a.click(); } else requestAnimationFrame(see); }; requestAnimationFrame(see);
    }, kind === "first paint");
    p.on("request", (r) => { if (r.url().endsWith("/api/t") && r.postData()?.includes('"a":"email"')) sent++; });
    await p.goto(`${base}/p/${seed.plain.slug}`, { waitUntil: kind === "at once" || kind === "first paint" ? "commit" : "load" });
    if (kind === "ready" || kind === "phone") { await slides(p); await p.waitForTimeout(500); }
    const link = which === "new" ? p.frameLocator("#wd-frame").locator('a[href^="mailto:"]').first() : p.locator('a[href^="mailto:"]').first();
    if (kind !== "first paint") await (kind === "phone" ? link.tap({ noWaitAfter: true }) : link.click({ noWaitAfter: true }));
    let left = null; const from = Date.now(); while (Date.now() - from < 2500 && left === null) { await new Promise((r) => setTimeout(r, 25)); if (!p.url().startsWith(base)) left = Date.now() - from; }
    const n = heard.filter((m) => m.t === "wd:app").length;
    if (which === "new") check(`${engine} ${kind} ${i + 1}: the page around the slides hears of the click once`, n === 1, { heard: heard.map((m) => `${m.t}@${m.at}`), page: left === null ? "stays" : `leaves after ${left} ms` });
    else note(`${engine} ${kind} ${i + 1}`, { page: left === null ? "stays" : `leaves after ${left} ms`, counted: sent });
    await c.close();
  }
  await b.close();
}
await done();
