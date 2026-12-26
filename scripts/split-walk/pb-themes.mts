// Temporary: every theme printed three ways, one change at a time.  pb-themes.mts <theme ...>
import { launch } from "./lib.mts";
import { SLIDES } from "./ink.mts";
import { boxes, contrast, differ, EXACT, ink, open, paper, publicPage, sheets, type Sheet } from "./pb.mts";
const MD = SLIDES.map((s) => s.md).join("\n\n---\n\n"), b = await launch(); let failed = 0;
for (const t of process.argv.slice(2)) {
  const plain = await open(b, publicPage(MD, t)), took: Record<string, Sheet[]> = {};
  await plain.page.emulateMedia({ media: "print" }); const where = await boxes(plain.slides);
  took.ticked = sheets(await paper(plain.page, true), t); took.unticked = sheets(await paper(plain.page, false), t);
  const lined = await open(b, publicPage(MD, t, "slides")); took.line = sheets(await paper(lined.page, false), t);
  const around = await open(b, publicPage(MD, t, "around")); took.around = sheets(await paper(around.page, false), t);
  const old = await open(b, publicPage(MD, t, "slides", EXACT.replace("print-color-adjust:exact}", "}"))); took.prefixed = sheets(await paper(old.page, false), t);
  for (const x of [plain, lined, around, old]) await x.page.close();
  const same = { "unticked and ticked": differ(took.unticked, took.ticked), "unticked with the line and ticked": differ(took.line, took.ticked), "line only in the page around, and unticked": differ(took.around, took.unticked), "only the -webkit- name, and ticked": differ(took.prefixed, took.ticked) };
  console.log(`N ${t} | ${took.ticked.length} sheets for ${SLIDES.length} slides | ${Object.entries(same).map(([k, v]) => `${k}: ${v}`).join(" | ")}`);
  if (took.ticked.length !== SLIDES.length) { failed++; continue; }
  if (same["unticked with the line and ticked"] !== "the same") failed++;
  console.log(`I ${t} | ink on the paper: unticked ${ink(took.unticked).toFixed(1)} %, ticked ${ink(took.ticked).toFixed(1)} %, unticked with the line ${ink(took.line).toFixed(1)} %`);
  const rows = where.map((q) => ({ ...q, s: SLIDES[q.slide], on: contrast(took.ticked[q.slide], q), off: contrast(took.unticked[q.slide], q), line: contrast(took.line[q.slide], q) }));
  for (const [sort, R] of [["text", rows.filter((r) => !r.mark && !r.name.startsWith("chart"))], ["words in charts", rows.filter((r) => r.name.startsWith("chart text"))], ["marks of charts", rows.filter((r) => r.mark)]] as const) for (const kind of ["plain", "split", "center", "cover"]) {
    const K = R.filter((r) => r.s.kind === kind); if (!K.length) continue; const low = (k: "on" | "off" | "line") => { const w = K.reduce((a, r) => (r[k] < a[k] ? r : a)); return `${K.filter((r) => r[k] < 3).length} below 3, ${K.filter((r) => r[k] < 1.5).length} below 1.5, least ${w[k].toFixed(2)} (${w.s.what}, ${w.name})`; };
    console.log(`C ${t} | ${sort} | ${kind} | ${K.length} | ticked: ${low("on")} | unticked: ${low("off")} | line: ${K.filter((r) => r.line < 3).length} below 3 | new when unticked: ${K.filter((r) => r.off < 3 && r.on >= 3).length} below 3, of them ${K.filter((r) => r.off < 1.5 && r.on >= 3).length} below 1.5`);
  }
}
await b.close(); process.exit(failed ? 1 : 0);
