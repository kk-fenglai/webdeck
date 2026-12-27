import { launch, serve } from "./serve.mts";
const engine = process.argv[2] as "firefox", scrolls = process.argv[4] === "scroll", end = Date.now() + +(process.argv[3] ?? 80) * 1000;
const b = await launch(engine), { site, stop } = await serve(process.env.BUILT ?? "/tmp/lw/built", {});
const out: Record<string, number> = {}, shown: string[] = [], after: Record<string, number> = {}; let pictures = 0, unchanged = 0; const near: number[] = [];
await Promise.all([1, 2, 3, 4].map(async (who) => {
  const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.addInitScript(`window.trace=[]; let n=0; for(const t of ["pointerdown","mousedown","mouseup","click"])addEventListener(t,(e)=>trace.push(Math.round(performance.now())+" outer "+t+" "+e.target.tagName),true); const heard=new WeakSet(); window.f0=()=>[...document.querySelectorAll('iframe[title="preview"]')];
  setInterval(()=>{for(const f of document.querySelectorAll("iframe")){const w=f.contentWindow;if(!w?.document?.body?.childElementCount||heard.has(w.document))continue;heard.add(w.document);f.n??=++n;const say=(x)=>trace.push(Math.round(performance.now())+" #"+f.n+" "+x);say("here");for(const t of ["pointerdown","mouseup","click","focusin","focusout","scroll"])w.addEventListener(t,(e)=>say(t+" "+(e.target.tagName??"doc")+" y"+e.clientY+" h2 "+Math.round(w.document.querySelector("h2").getBoundingClientRect().top)),true)}},3)`);
  await page.goto(`${site}/studio`); await page.frameLocator('iframe[title="preview"]').locator("h2").first().waitFor(); await page.waitForTimeout(500);
  const place = () => page.evaluate(() => { const f = (window as any).f0()[0], h = f.contentDocument.querySelector("h2"), a = f.getBoundingClientRect(), s = a.width / f.offsetWidth, r = h.getBoundingClientRect(); return { x: a.x + s * (r.x + 60), y: a.y + s * (r.y + r.height / 2) }; });
  let to = "第一段说明文字。", due = 200;
  for (let i = 0; Date.now() < end; i++) try {
    await page.waitForFunction(() => (window as any).f0()[0]?.contentDocument?.querySelector("h2"), null, { timeout: 5000 });
    await page.evaluate((s) => { const w = (window as any).f0()[0].contentWindow; w.scrollTo(0, 0); if (!s) w.document.querySelector("h2").scrollIntoView({ block: "center" }); }, scrolls); await page.waitForTimeout(80);
    if (scrolls) await page.evaluate(() => (window as any).f0()[0].contentDocument.querySelector("h2").scrollIntoView({ block: "center" }));
    const at = await place(); if (scrolls) { await page.evaluate(() => (window as any).f0()[0].contentWindow.scrollTo(0, 0)); await page.waitForTimeout(80); }
    const next = `同事的话${who}${i}。`;
    await page.evaluate(([a, c]) => { const w = window as any; w.trace.length = 0; const was = w.f0()[0].contentDocument, begun = performance.now(); w.changed = null; const look = setInterval(() => { const f = w.f0(), d = f[0]?.contentDocument; if (f.length === 1 && d !== was && d?.querySelector("h2")) { w.changed = performance.now() - begun; w.trace.push(Math.round(performance.now()) + " new page seen"); clearInterval(look); } }, 2); w.sent = null; w.begun = begun; w.theirs(a, c); w.answer(); const o = w.f0()[0]; new MutationObserver((m, me) => { if (!o.isConnected) { w.trace.push(Math.round(performance.now()) + " old page gone"); me.disconnect(); } }).observe(document.body, { childList: true, subtree: true }); }, [to, next]); to = next;
    await page.waitForTimeout(Math.max(0, due - 45 + Math.random() * 60));
    if (scrolls) await page.evaluate(() => (window as any).f0()[0].contentDocument.querySelector("h2").scrollIntoView({ block: "center" }));
    await page.evaluate(() => { const w = window as any; w.sent = performance.now() - w.begun; w.trace.push(Math.round(performance.now()) + " click sent"); }); await page.mouse.click(at.x, at.y); await page.waitForTimeout(500);
    const r = await page.evaluate(() => { const f = (window as any).f0()[0], el = f.contentDocument.activeElement; return { on: el.tagName + (el.isContentEditable ? "+" : "-"), trace: "outer focus " + document.activeElement!.tagName + " | now " + Math.round(performance.now()) + " | " + (window as any).trace.join(" | ") }; });
    const { changed, sent } = await page.evaluate(() => { const w = window as any; return { changed: w.changed, sent: w.sent }; }) as { changed: number | null; sent: number };
    if (changed) { due += (changed - sent) / 3; near.push(Math.round(sent - changed)); } else { due += 40; unchanged++; }
    out[r.on] = (out[r.on] ?? 0) + 1; if (r.on === "BODY-") {
      shown.push(r.on + ": " + r.trace);
      const says = () => page.evaluate(() => document.querySelector("header [role=status]")?.textContent ?? "nothing");
      const before = await says(), was = await page.evaluate(() => (window as any).server.text);
      await page.keyboard.type("漏掉的字", { delay: 60 });
      const at = async () => ({ ...await page.evaluate(() => { const d = (window as any).f0()[0].contentDocument, s = d.getSelection(); return { typed: document.body.textContent!.includes("漏掉") || d.body.textContent.includes("漏掉"), field: !!d.querySelector("[contenteditable]"), caret: s?.rangeCount && s.isCollapsed ? (s.anchorNode?.nodeName ?? "none") : "none", on: d.activeElement.tagName }; }), says: await says() });
      const now = await at(); await page.waitForTimeout(1600); const later = await at(), saved = await page.evaluate(() => (window as any).server.text);
      const line = `before typing it says ${before}; at once ${JSON.stringify(now)}; 1.6 s later ${JSON.stringify(later)}; the server's text changed: ${saved !== was}`;
      after[line] = (after[line] ?? 0) + 1;
      if (process.env.OUT && pictures++ < 2) await page.screenshot({ path: `${process.env.OUT}/${engine}-${pictures}.png` });
    }
    await page.mouse.click(420, 890); await page.evaluate(() => (window as any).f0()[0].contentDocument.activeElement.blur()); await page.waitForTimeout(350);
  } catch (e) { out.broke = (out.broke ?? 0) + 1; if (out.broke < 4) console.log("broke", String(e).slice(0, 300)); }
}));
near.sort((a, b) => a - b); console.log(engine, JSON.stringify(out), `the click was sent from the page's change on, in ms: middle half ${near[near.length >> 2]} to ${near[(near.length * 3) >> 2]}; ${near.filter((n) => Math.abs(n) < 30).length} of ${near.length} within 30; page not changed within the wait: ${unchanged}`); for (const [l, n] of Object.entries(after)) console.log(`MISSED ${n} times: ${l}`); for (const s of shown.slice(0, 6)) console.log(s.slice(0, 1200)); await b.close(); stop();
