// Temporary: columns without anything too long, against the runtime of 42b405d: every pixel on the screen, every byte of the PDF.
import { before, build, check, done, launch, show, THEMES } from "./lib.mts";
import { data, LONG, PIC, split as sp } from "./decks.mts";
const list = (n: number, m = "Point") => Array.from({ length: n }, (_, i) => `- ${m} ${i}: every order is inspected`).join("\n"), short = "```js\nconst a = 1;  \n\n\tif (a) {\n    run(a);\n}\n```";
const four = "| Model | Certification | Specification | Incoterm |\n|---|---|---|---|\n| HX-200-ANODISED | EN-IEC-61000-6-3 | 1200x800x640mm | FOB-Ningbo |", five = "| Model | Certification | Specification | Incoterm | Quantity |\n|---|---|---|---|---|\n| HX-200-ANODISED | EN-IEC-61000-6-3 | 1200x800x640mm | FOB-Ningbo | 5000pcs/month |";
const PLAIN = [sp(list(3), list(4)), sp(PIC, list(3)), sp("{{chart:bar}}", list(2)), sp("{{chart:bar}}", PIC), sp(four, "Text"), sp("1. First we agree on the terms\n2. Then samples\n10. Payment", "### A second heading\n\nUse `npm run build` and [our website](https://x.example/), or write to a@example.com"), sp("Everything is inspected before delivery", five), sp(list(22), list(4)), sp("> A quote\n\n1. one\n2. two", "Text"), sp(`${list(16)}\n\n${five}`, list(2)), sp(list(14), `${list(14)}\n\n${PIC}`), LONG.find((s) => s.table)!.md];
const CODE = [sp("{{chart:bar}}", short), sp(short, PIC), sp("> A quote", `${short}\n\nText`)];
const b = await launch(), strip = (x: Buffer) => x.toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, ""), code: string[] = [], jobs = THEMES.flatMap((t) => [[t, PLAIN], [t, CODE]] as const);
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) {
  const [t, S] = job, html = build(S.join("\n\n---\n\n"), t, "en", data), pages = [];
  for (const h of [before(html), html]) { const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, h, "?mode=present"); await p.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}" }); pages.push(p); }
  const says = (what: string, ok: boolean) => { if (S === PLAIN) check(`${t}: ${what}`, ok, "differs"); else if (!ok) code.push(`${t} ${what}`); };
  for (let i = 1; i <= S.length; i++) { const shots = []; for (const p of pages) { await p.evaluate((i) => (window as any).webdeck.go(i), i); await p.waitForTimeout(80); shots.push(await p.screenshot()); } says(`presented, slide ${i}`, shots[0].equals(shots[1])); }
  for (const w of [1366, 390]) { const shots = []; for (const p of pages) { await p.setViewportSize({ width: w, height: 6000 }); await p.evaluate(() => { (window as any).webdeck.setMode("web"); scrollTo(0, 0); document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); }); await p.waitForTimeout(400); shots.push(await p.screenshot()); } says(`web, ${w} wide`, shots[0].equals(shots[1])); }
  const pdfs = []; for (const p of pages) { await p.setViewportSize({ width: 1280, height: 720 }); pdfs.push(strip(await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }))); }
  says("PDF", pdfs[0] === pdfs[1]);
  for (const p of pages) await p.close();
} }));
await b.close(); console.log(`with short code, not checked: ${code.length} of ${THEMES.length * (CODE.length + 3)} differ:`, code.sort().join(", "));
done(THEMES.length * (PLAIN.length + 3));
