// Temporary: what must not change, against the runtime and themes before: every pixel on the screen, every byte of the PDF.  same-chart.mts [theme ...]
import { before, build, check, differ, done, launch, show, THEMES } from "./lib.mts";
import { data, fence, line, many, PIC, split as sp } from "./decks.mts";
const list = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i}: every order is inspected`).join("\n"), C = "<!-- .class: center -->\n\n", V = "<!-- .class: cover -->\n\n", T = "## Title\n\n", BAR = "{{chart:bar}}", TAB = "{{chart:tab}}", table = "| Model | Price |\n|---|---|\n| HX-200 | US$1.20 |";
const KEPT = [`${T}${BAR}`, `${T}${TAB}`, `${T}${list(6)}\n\n${BAR}`, `${T}${BAR}\n\n${BAR}`, sp(BAR, TAB), `${V}# Title\n\nAcme`, `${C}${T}${list(4)}`, `${C}${T}${table}\n\n[A link](https://x.example/) and **bold**, \`code\``, `${C}${T}${PIC}`, `${C}${T}> A quote\n\nAcme`, `${C}${T}### Heading\n\n1. one\n2. two`];
const CODE = [`${T}${fence(["const a = 1;", "  run(a);"])}`, `${T}${fence(many(3, line))}`, sp(fence([line(1)]), "- one"), `${C}${T}${fence(["const a = 1;"])}`], COVER = [`${V}# Title\n\n${BAR}`, `${V}# Title\n\n${TAB}`], CENTRED = [`${C}${T}${BAR}`, `${C}${T}${TAB}`, `${C}${T}Text\n\n${BAR}\n\nAfter`];
const themes = process.argv.length > 2 ? process.argv.slice(2) : THEMES, b = await launch(), strip = (x: Buffer) => x.toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, ""), meant: string[] = []; let want = 0;
const jobs = themes.flatMap((t) => [["kept", KEPT], ["code", CODE], ["covers", COVER], ["centred charts", CENTRED]].map(([k, S]) => [t, k, S] as [string, string, string[]]));
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) {
  const [t, kind, S] = job, html = build(S.join("\n\n---\n\n"), t, "en", data), pages = [];
  for (const h of [before(html), html]) { const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, h, "?mode=present"); await p.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}" }); pages.push(p); }
  // emerald's code moves by 6 pixels, its covers are centred, and charts on centred slides are what this is about: vellum had them right
  const ment = (web: boolean) => (kind === "code" && t === "emerald-editorial") || (!web && ((kind === "covers" && t === "emerald-editorial") || (kind === "centred charts" && t !== "vellum")));
  const says = async (what: string, web: boolean, x: any, y: any) => { const ok = Buffer.isBuffer(x) ? x.equals(y) : x === y, why = ok ? "" : Buffer.isBuffer(x) ? await differ(pages[0], x, y) : "other bytes"; if (ment(web)) { if (!ok) meant.push(`${t} ${kind}: ${what}`); } else { want++; check(`${t} ${kind}: ${what}`, ok, why); } };
  for (let i = 1; i <= S.length; i++) { const shots = []; for (const p of pages) { await p.evaluate((i) => (window as any).webdeck.go(i), i); await p.waitForTimeout(80); shots.push(await p.screenshot()); } await says(`presented, slide ${i}`, false, shots[0], shots[1]); }
  const pdfs = []; for (const p of pages) pdfs.push(strip(await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }))); await says("PDF", false, pdfs[0], pdfs[1]);
  for (const w of [1366, 390]) { const shots = []; for (const p of pages) { await p.setViewportSize({ width: w, height: 6000 }); await p.evaluate(() => { (window as any).webdeck.setMode("web"); scrollTo(0, 0); document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); }); await p.waitForTimeout(400); shots.push(await p.screenshot()); } await says(`web, ${w} wide`, true, shots[0], shots[1]); }
  for (const p of pages) await p.close();
} }));
await b.close(); console.log(`meant to change, and changed: ${meant.length}`); done(want);
