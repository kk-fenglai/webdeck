// Temporary: the contrast of each text as it is painted, read from the pixels at three times the size. Independent of verify:fit, in any browser.  seen.mts <browser>   OLD=1: before
import { before, build, check, done, launch, show, type Engine } from "./lib.mts";
import { data } from "./decks.mts";
import { BRANDS, MARKS, meant, SLIDES, STILL } from "./ink.mts";
const old = !!process.env.OLD, b = await launch(process.argv[2] as Engine), jobs = [...BRANDS.map(([c, sort]) => ["vault", c, sort]), ["signal", "", ""], ["emerald-editorial", "", ""]]; let want = 0; const said: string[] = [];
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) {
  const [t, brand, sort] = job, S = SLIDES.filter((s) => meant(t, s)), html = build(S.map((s) => s.md).join("\n\n---\n\n"), t, "en", data, brand || undefined), p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3, reducedMotion: "reduce" });
  await show(p, old ? before(html) : html, "?mode=present"); await p.addStyleTag({ content: STILL }); await p.waitForTimeout(200);
  for (const form of ["presented", "web page"]) {
    if (form === "web page") { if (t !== "vault") break; await p.evaluate(() => { (window as any).webdeck.setMode("web"); document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); }); }
    let least = 99, who = "", low = 0, n = 0, leastMark = 99, lowMarks = 0, nMarks = 0, apart = 99;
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
      const marks = await p.evaluate(async ([png, i, sel]) => { const im = new Image(); im.src = `data:image/png;base64,${png}`; await im.decode(); const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(im, 0, 0); const k = im.width / innerWidth;
        const at = (x: number, y: number) => [...g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3), s = document.querySelectorAll<HTMLElement>(".slide")[i as number], out: { n: string; what: string; is: number[]; bg: number[] }[] = []; let hidden = 0;
        for (const e of s.querySelectorAll<SVGGraphicsElement>(sel as string)) { const q = e.getClientRects()[0]; if (!q) continue; if (q.top < 0 || q.bottom > innerHeight) { hidden++; continue; }
          const n = /--wd-chart-(\d)/.exec(e.getAttribute("style")!)![1], what = e.tagName; let x = q.x + q.width / 2, y = q.y + q.height / 2;
          if (what === "polyline") { const l = e as unknown as SVGPolylineElement, [a, b] = [l.points[0], l.points[1]], m = e.getScreenCTM()!, w = new DOMPoint(a.x + (b.x - a.x) / 4, a.y + (b.y - a.y) / 4).matrixTransform(m); x = w.x; y = w.y; }
          // beside the chart, on the same height: the ground a cover has there
          const b = e.closest("svg")!.getBoundingClientRect(); out.push({ n, what, is: at(x, y), bg: at(b.left - 6, y) }); }
        return { out, hidden }; }, [shot.toString("base64"), i, MARKS] as const);
      const lum = (c: number[]) => c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)), Y = (c: number[]) => { const [r, g, b] = lum(c); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const lab = (c: number[]) => { const [r, g, b] = lum(c).map((v) => (v + 0.05) / 1.05), [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt); return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]; };
      if (/chart|bars|lines/.test(s.what) && !old) { want++; check(`${t} ${brand} ${form}, ${s.kind} ${s.what}: every mark was in the picture`, marks.out.length >= (s.what === "chart" ? 4 : s.what === "bars" ? 12 : 16) && !marks.hidden, marks); }
      if (t === "vault") for (const m of marks.out) { const [a, z] = [Y(m.is), Y(m.bg)].sort((u, v) => v - u), x = (a + 0.05) / (z + 0.05); if (x < leastMark) leastMark = x; if (x < 2.95) lowMarks++; nMarks++; if (!old) { want++; check(`${t} ${brand} ${form}, ${s.kind} ${s.what}, ${m.what} in colour ${m.n}`, x >= 2.95, `${x.toFixed(2)} ${m.is} on ${m.bg}`); }
        for (const o of marks.out) if (o.n > m.n && o.what === m.what && o.what !== "tspan") { const u = lab(o.is), far = Math.hypot(...lab(m.is).map((v, j) => v - u[j])); if (far < apart) apart = far; if (!old) { want++; check(`${t} ${brand} ${form}, ${s.kind} ${s.what}, ${m.what}, colours ${m.n} and ${o.n}`, far >= (brand === "#ff5a1f" ? 0.066 : 0.098), far.toFixed(3)); } } }
      for (const [name, x] of found) { n++; if (x < 2.95) low++; if (x < least) { least = x; who = `${s.kind} ${s.what}, ${name}`; } if (!old) { want++; check(`${t} ${brand} ${form}, ${s.kind} ${s.what}, ${name}`, x >= 2.95, x.toFixed(2)); } }
    }
    said.push(`${t} ${brand || "its own colours"} ${sort} | ${form}: ${least.toFixed(2)} at least (${who}), ${low} of ${n} below 3${nMarks ? `; charts ${leastMark.toFixed(2)} at least, ${lowMarks} of ${nMarks} marks below 3, colours ${apart.toFixed(3)} apart` : ""}`);
  }
  await p.close();
} }));
await b.close(); console.log(said.sort().map((x) => `N ${old ? "before" : "now"} ${x}`).join("\n")); if (old) process.exit(0); done(want);
