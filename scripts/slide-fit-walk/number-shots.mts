// Temporary: the page number beside code and columns.  FONTS=1 number-shots.mts <folder>
import { writeFileSync } from "node:fs";
import { protectHtml } from "@/lib/slides/sharing";
import { deck } from "./decks.mts";
import { before, build, launch, show } from "./lib.mts";
const out = process.argv[2], b = await launch(), code = (n: number) => `## Code\n\n\`\`\`\n${Array.from({ length: n }, (_, i) => `line ${i + 1} of the code`).join("\n")}\n\`\`\``, li = (n: number, m: string) => Array.from({ length: n }, (_, i) => `- ${m}${i} point`).join("\n");
for (const [theme, fits] of [["emerald-editorial", 18], ["vellum", 17]] as const) for (const old of [true, false]) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } }), html = protectHtml(build(deck([code(26), code(fits), `<!-- .class: split -->\n\n## Columns\n\n### A\n\n${li(14, "a")}\n\n### B\n\n${li(20, "b")}`], false), theme, "en"), { viewOnly: false, watermark: { name: "Test Person", date: "2026-12-25" } });
  await show(p, old ? before(html) : html); await p.waitForTimeout(400);
  writeFileSync(`${out}/number-${theme}-${old ? "before" : "after"}.pdf`, await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true })); await p.close();
}
await b.close();
