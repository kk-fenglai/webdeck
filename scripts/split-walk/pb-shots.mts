// Temporary: slides on paper, three ways side by side.  pb-shots.mts <folder> <theme ...>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { launch } from "./lib.mts";
import { SLIDES } from "./ink.mts";
import { open, paper, publicPage } from "./pb.mts";
const [out, ...themes] = process.argv.slice(2), b = await launch(), of = (k: string, w: string) => SLIDES.find((s) => s.kind === k && s.what === w)!.md, MD = [of("cover", "text"), of("cover", "bars"), of("center", "text"), of("center", "code"), of("center", "lines"), of("plain", "table"), of("split", "text")].join("\n\n---\n\n");
for (const t of themes) {
  const png = (pdf: Uint8Array) => { const d = mkdtempSync("/tmp/ps-"); writeFileSync(`${d}/a.pdf`, pdf); execFileSync("pdftoppm", ["-png", "-r", "64", `${d}/a.pdf`, `${d}/s`]); return readdirSync(d).filter((f) => f.endsWith(".png")).sort().map((f) => readFileSync(`${d}/${f}`).toString("base64")); };
  const plain = await open(b, publicPage(MD, t)), lined = await open(b, publicPage(MD, t, "slides"));
  const cols = [png(await paper(plain.page, false)), png(await paper(plain.page, true)), png(await paper(lined.page, false))], g = await b.newPage({ viewport: { width: 1340, height: 800 } });
  await g.setContent(`<body style="margin:0;background:#ddd;font:600 15px sans-serif"><div style="padding:8px 12px">${t}: the public page on paper</div><div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px 12px;padding:0 12px 12px">${["Now, Background graphics not ticked", "Now, ticked (as the exported PDF)", "With the one line, not ticked"].map((x) => `<div>${x}</div>`).join("")}${cols[0].map((_, i) => cols.map((c) => `<img style="width:100%;display:block;border:1px solid #777" src="data:image/png;base64,${c[i]}">`).join("")).join("")}</div>`);
  writeFileSync(`${out}/${t}.png`, await g.screenshot({ fullPage: true })); for (const p of [g, plain.page, lined.page]) await p.close();
}
await b.close();
