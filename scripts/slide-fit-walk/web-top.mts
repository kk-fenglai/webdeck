// Temporary: the scrolling page in a window larger than a slide: does a cover or a centred slide move when paper is made ready, the notice asks, or the reader comes back from presenting.
//   web-top.mts <browser> [theme ...]   OUT=<folder>
import { writeFileSync } from "node:fs";
import { slidesReader } from "@/lib/slides/frame";
import { build, check, done, launch, show, THEMES, type Engine } from "./lib.mts";
const [engine, ...named] = process.argv.slice(2), themes = named.length ? named : THEMES;
const code = (n: number) => ["> Said", ">", "> ```", ...Array.from({ length: n }, (_, i) => `> line ${i + 1}`), "> ```"].join("\n");
const S = [...[8, 9, 10, 11, 12, 14, 16].map((n) => `<!-- .class: cover -->\n\n# Terms\n\n${code(n)}`), ...[9, 11, 14].map((n) => `<!-- .class: center -->\n\n## Terms\n\n${code(n)}`), "## End"];
const b = await launch(engine as Engine), WAYS = ["Ctrl", "pointer leaves", "blur", "presented and back", "unfit"], jobs = themes.flatMap((t) => [[1440, 1000], [1280, 720]].map(([w, h]) => [t, w, h] as const));
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) { const [t, w, h] = job;
  const own = build(S.join("\n\n---\n\n"), t, "en").replace("</head>", "<style>*,*::before,*::after{transition:none!important;animation:none!important}</style></head>");
  const html = slidesReader({ html: own, lang: "en", title: "x", langs: ["en"], end: "", head: "" }), moved: string[] = []; let most = 0;
  for (const way of WAYS) {
    const p = await b.newPage({ viewport: { width: w, height: h }, reducedMotion: "reduce" }); await show(p, html, "?mode=web"); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue("--wd-slides")); const f = p.frames()[1]; await p.waitForTimeout(400);
    const tops = () => f.evaluate(() => [...document.querySelectorAll<HTMLElement>(".slide:not(.wd-page)")].map((s) => Math.round(s.querySelector("h1,h2")!.getBoundingClientRect().top - s.getBoundingClientRect().top)));
    const shots = async () => { const out: Buffer[] = []; for (const n of [0, 2, 4, 8]) { await f.evaluate((n) => document.querySelectorAll(".slide:not(.wd-page)")[n].scrollIntoView({ block: "start", behavior: "instant" }), n); await f.waitForFunction((n) => (window as any).webdeck.index === n + 1, n, { timeout: 5000 }).catch(() => moved.push(`${way}: scrolled to slide ${n + 1}, the page does not say so`)); await p.waitForTimeout(150); out.push(await p.screenshot()); } return out; };
    await shots(); const y = await tops(), one = await shots();
    if (way === "Ctrl") await p.keyboard.press("Control"); else if (way === "pointer leaves") await f.evaluate(() => { document.documentElement.dispatchEvent(new MouseEvent("mouseleave")); }); else if (way === "blur") await f.evaluate(() => { dispatchEvent(new Event("blur")); });
    else if (way === "unfit") await f.evaluate(() => { (window as any).webdeck.unfit(); }); else { await f.evaluate(() => { (window as any).webdeck.setMode("present"); }); await p.waitForTimeout(300); await f.evaluate(() => { (window as any).webdeck.setMode("web"); }); }
    await p.waitForTimeout(300); const z = await tops(), two = await shots(), off = y.map((v, i) => v - z[i]), px = one.filter((x, i) => !x.equals(two[i])).length;
    most = Math.max(most, ...off.map(Math.abs)); if (px || off.some(Boolean)) moved.push(`${way}: titles move by ${off.join()}, ${px} of 4 pictures differ`);
    if (px && process.env.OUT) { const i = one.findIndex((x, i) => !x.equals(two[i])); for (const [n, x] of [["before", one[i]], ["after", two[i]]] as const) writeFileSync(`${process.env.OUT}/web-${t}-${w}-${way.replace(/ /g, "-")}-${[0, 2, 4, 8][i]}-${n}.png`, x); }
    await p.close();
  }
  check(`${t} ${w}x${h}: nothing moves`, !moved.length, `most ${most} | ${moved.slice(0, 5).join(" | ")}`);
} }));
await b.close(); done(themes.length * 2);
