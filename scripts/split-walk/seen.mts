// Temporary: the contrast of each text as it is painted, read from the pixels at three times the size. Independent of verify:fit, in any browser.  seen.mts <browser>   OLD=1: before
import { before, build, check, done, launch, show, type Engine } from "./lib.mts";
import { data } from "./decks.mts";
import { BRANDS, meant, SLIDES, STILL } from "./ink.mts";
const old = !!process.env.OLD, b = await launch(process.argv[2] as Engine), jobs = [...BRANDS.map(([c, sort]) => ["vault", c, sort]), ["signal", "", ""], ["emerald-editorial", "", ""]]; let want = 0; const said: string[] = [];
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) {
  const [t, brand, sort] = job, S = SLIDES.filter((s) => meant(t, s)), html = build(S.map((s) => s.md).join("\n\n---\n\n"), t, "en", data, brand || undefined), p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3, reducedMotion: "reduce" });
  await show(p, old ? before(html) : html, "?mode=present"); await p.addStyleTag({ content: STILL }); await p.waitForTimeout(200);
  for (const form of ["presented", "web page"]) {
    if (form === "web page") { if (t !== "vault") break; await p.evaluate(() => { (window as any).webdeck.setMode("web"); document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); }); }
    let least = 99, who = "", low = 0, n = 0;
    for (const [i, s] of S.entries()) {
      await p.evaluate(([n, web]) => (web ? document.querySelectorAll(".wd-frame")[n as number].scrollIntoView({ block: "center", behavior: "instant" }) : (window as any).webdeck.go((n as number) + 1)), [i, form === "web page"] as const); await p.waitForTimeout(150);
      const shot = await p.screenshot();
      const found = await p.evaluate(async ([png, i]) => { const im = new Image(); im.src = `data:image/png;base64,${png}`; await im.decode(); const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(im, 0, 0); const k = im.width / innerWidth;
        const lum = (r: number, gg: number, b: number) => { const f = (v: number) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b); };
        const s = document.querySelectorAll<HTMLElement>(".slide")[i as number], w = document.createTreeWalker(s, 4), r = document.createRange(), out: [string, number][] = [];
        for (let n; (n = w.nextNode()); ) { const e = n.parentElement!; if (!n.textContent!.trim() || e.closest(".notes,.wd-more,.wd-swipe")) continue; r.selectNodeContents(n); const q = r.getClientRects()[0]; if (!q || q.width < 2 || q.top < 0 || q.bottom > innerHeight) continue;
          const d = g.getImageData(Math.floor(q.x * k), Math.floor(q.y * k), Math.ceil(q.width * k), Math.ceil(q.height * k)).data, count = new Map<number, number>(); for (let j = 0; j < d.length; j += 4) { const v = (d[j] << 16) | (d[j + 1] << 8) | d[j + 2]; count.set(v, (count.get(v) ?? 0) + 1); }
          // what is behind the text is the colour there is most of; the text itself is the one that stands out most, with enough of it to be no accident
          const L = (v: number) => lum(v >> 16, (v >> 8) & 255, v & 255), bg = L([...count].reduce((a, x) => (x[1] > a[1] ? x : a))[0]); const best = [...count].map(([v, m]) => { const a = L(v); return [(Math.max(a, bg) + 0.05) / (Math.min(a, bg) + 0.05), m]; }).sort((a, x) => x[0] - a[0]); let m = 0, x = 1; for (const [ratio, many] of best) { m += many; if (m >= 12) { x = ratio; break; } }
          out.push([`${e.className && typeof e.className === "string" ? e.className.split(" ")[0] : e.tagName.toLowerCase()} "${n.textContent!.trim().slice(0, 14)}"`, x]); }
        return out; }, [shot.toString("base64"), i] as const);
      for (const [name, x] of found) { n++; if (x < 2.95) low++; if (x < least) { least = x; who = `${s.kind} ${s.what}, ${name}`; } if (!old && form === "presented") { want++; check(`${t} ${brand} ${form}, ${s.kind} ${s.what}, ${name}`, x >= 2.95, x.toFixed(2)); } }
    }
    said.push(`${t} ${brand || "its own colours"} ${sort} | ${form}: ${least.toFixed(2)} at least (${who}), ${low} of ${n} below 3`);
  }
  await p.close();
} }));
await b.close(); console.log(said.sort().map((x) => `N ${old ? "before" : "now"} ${x}`).join("\n")); if (old) process.exit(0); done(want);
