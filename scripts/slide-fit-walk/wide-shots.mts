// Temporary: PDFs of columns, and of a table without a head, from which something wide goes to the next page.  BEFORE=<commit> wide-shots.mts <folder>
import { writeFileSync } from "node:fs";
import { before, build, launch, show } from "./lib.mts";
const [out] = process.argv.slice(2), b = await launch();
const li = (n: number) => Array.from({ length: n }, (_, i) => `- Point ${i + 1}: every order is inspected before it leaves the factory`).join("\n");
const split = (last: string) => `<!-- .class: split -->\n\n## Terms for the three series\n\n### Agreed\n\n${li(16)}\n\n${last}\n\n### Open\n\n- Colour\n- Packing`;
const table = "| Model | Price in dollars | Finish of the surface | Certificate |\n|---|---|---|---|\n" + [1, 2, 3].map((i) => `| HX-${i}00-ANODISED | US$1.${i}0 | Electropolished | ISO-9001-2015 |`).join("\n");
const bare = `## Orders\n\n<table>${Array.from({ length: 12 }, (_, i) => `<tr><td>Point ${i + 1}: every order is inspected before it leaves the factory, with a copy of the report for the customer</td><td>every order is inspected before it leaves</td></tr>`).join("")}<tr><td>https://www.example.com/catalogue_2027/anodised_aluminium_HX200/specification.pdf</td><td>x</td></tr></table>`;
const md = [split(table), split("```\nconst order = await client.orders.create({ model: 1, quantity: 2 });\n```"), split("- https://www.example.com/catalogue_2027/anodised_aluminium_HX200/spec"), bare].join("\n\n---\n\n");
for (const theme of ["light", "cartesian", "biennale-yellow"]) for (const old of [true, false]) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" }), html = build(theme === "biennale-yellow" ? bare : md, theme, "en");
  await show(p, old ? before(html) : html);
  writeFileSync(`${out}/wide-${theme}-${old ? "before" : "after"}.pdf`, await p.pdf({ width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true })); await p.close();
}
await b.close();
