// Temporary: what the real studio says of long code on slides without columns.  flat-editor.mts <browser> <folder build.mjs wrote>
import { writeFileSync } from "node:fs";
import { check, done } from "./lib.mts";
import { fence, line, many } from "./decks.mts";
import { browser, open, said } from "./studio.mts";
const out = process.env.OUT, C = "<!-- .class: center -->\n\n", deck = (s: string) => ["<!-- .class: cover -->\n\n# Terms", "## Two\n\n- one", s, "## End"].join("\n\n---\n\n");
const wide = `| ${[1, 2, 3, 4].map((i) => `HX_200_ANODISED_ALUMINIUM_IN_EXPORT_CARTONS_${i}`).join(" | ")} |\n|---|---|---|---|\n| 1 | 2 | 3 | 4 |`, address = `https://www.example.com/${"catalogue_2027_".repeat(9)}`;
for (const size of ["desktop", "phone"] as const) for (const lang of ["zh", "en"] as const) for (const [name, c] of [["plain", ""], ["centred", C]] as const) {
  const says = async (md: string, shot = "") => { const p = await open(deck(`${c}## Title\n\n${md}`), { size, lang }), s = await said(p); if (shot && out && lang === "zh") writeFileSync(`${out}/studio-${process.argv[2]}-${size}-${name}-${shot}.png`, await p.screenshot()); await p.close(); return s; };
  const at = `${size} ${lang} ${name}`, [one, high, table, link] = [await says(fence([line(1)])), await says(fence(many(14, line)), "high"), await says(wide), await says(address)], W = /太宽|wide/;
  check(`${at}: a long line of code: nothing is said`, one === "", one);
  check(`${at}: too much code: it does not fit, and is not too wide`, (lang === "zh" ? /^第 3 页放不下/ : /^Slide 3 does not fit/).test(high) && !W.test(high), high);
  check(`${at}: a table that is too wide is said to be`, W.test(table), table); check(`${at}: an address that is too long is said to be`, W.test(link), link);
  if (size === "desktop") console.log(at, JSON.stringify([high, table, link]));
}
await browser.close(); done(32);
