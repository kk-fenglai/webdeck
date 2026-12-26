// Temporary: columns without anything too long, against the runtime before: every pixel on the screen, every byte of the PDF.
import { before, build, check, done, launch, show, THEMES, differ } from "./lib.mts";
import { data, PIC, split as sp } from "./decks.mts";
const list = (n: number, m = "Point") => Array.from({ length: n }, (_, i) => `- ${m} ${i}: every order is inspected`).join("\n"), short = "```js\nconst a = 1;  \n\n\tif (a) {\n    run(a);\n}\n```";
const four = "| Model | Certification | Specification | Incoterm |\n|---|---|---|---|\n| HX-200-ANODISED | EN-IEC-61000-6-3 | 1200x800x640mm | FOB-Ningbo |", five = "| Model | Certification | Specification | Incoterm | Quantity |\n|---|---|---|---|---|\n| HX-200-ANODISED | EN-IEC-61000-6-3 | 1200x800x640mm | FOB-Ningbo | 5000pcs/month |";
const C = "<!-- .class: center -->\n\n", wide = `| ${[1, 2, 3, 4].map((i) => `HX_200_ANODISED_ALUMINIUM_IN_EXPORT_CARTONS_${i}`).join(" | ")} |\n|---|---|---|---|\n| 1 | 2 | 3 | 4 |`, address = `https://www.example.com/${"catalogue_2027_".repeat(9)}`;
const small = "| Model | Price |\n|---|---|\n| HX-200 | US$1.20 |\n| HX-250 | US$1.68 |"; const flat = (t: string) => [`${t}${list(4)}`, `${t}${PIC}`, `${t}{{chart:bar}}`, `${t}${five}`, `${t}> A quote\n\nUse \`npm run build\``, `${t}${list(20)}`, `${t}${wide}`, `${t}${address}`];
const PLAIN = ["<!-- .class: cover -->\n\n# Terms\n\nAcme", ...flat("## Title\n\n"), ...flat(`${C}## Title\n\n`), sp(list(3), PIC), sp(list(3), small), sp(PIC, small), sp(small, "{{chart:bar}}")];
const CODE = [`## Title\n\n${short}\n\nText`, `${C}## Title\n\n${short}\n\nText`, `## Title\n\n- Point\n\n${short.split("\n").map((l) => "  " + l).join("\n")}`, sp("{{chart:bar}}", short)];
const b = await launch(), strip = (x: Buffer) => x.toString("latin1").replace(/\/(Creation|Mod)Date \([^)]*\)/g, ""), code: string[] = [], mine = process.argv.length > 2 ? process.argv.slice(2) : THEMES, jobs = mine.flatMap((t) => [[t, PLAIN], [t, CODE]] as const);
await Promise.all([0, 1].map(async () => { for (let job; (job = jobs.shift()); ) {
  const [t, S] = job, html = build(S.join("\n\n---\n\n"), t, "en", data), pages = [];
  for (const h of [before(html), html]) { const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }); await show(p, h, "?mode=present"); await p.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important}.wd-rv{opacity:1!important;transform:none!important}" }); pages.push(p); }
  const says = (what: string, ok: boolean) => { if (S === PLAIN) check(`${t}: ${what}`, ok, "differs"); else if (!ok) code.push(`${t} ${what}`); };
  for (let i = 1; i <= S.length; i++) { const shots = []; for (const p of pages) { await p.evaluate((i) => (window as any).webdeck.go(i), i); await p.waitForTimeout(80); shots.push(await p.screenshot()); } says(`presented, slide ${i}${S === CODE && !shots[0].equals(shots[1]) ? ` (${await differ(pages[0], shots[0], shots[1])})` : ""}`, shots[0].equals(shots[1])); }
  for (const w of [1366, 390]) { const shots = []; for (const p of pages) { await p.setViewportSize({ width: w, height: 6000 }); await p.evaluate(() => { (window as any).webdeck.setMode("web"); scrollTo(0, 0); document.querySelectorAll(".wd-frame").forEach((f) => f.classList.add("wd-in")); }); await p.waitForTimeout(400); shots.push(await p.screenshot()); } says(`web, ${w} wide`, shots[0].equals(shots[1])); }
  const pdfs = []; for (const p of pages) { await p.setViewportSize({ width: 1280, height: 720 }); pdfs.push(strip(await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true }))); }
  says("PDF", pdfs[0] === pdfs[1]);
  for (const p of pages) await p.close();
} }));
await b.close(); console.log(`with short code, not checked: ${code.length} of ${mine.length * (CODE.length + 3)} differ:`, code.sort().join(", "));
done(mine.length * (PLAIN.length + 3));
