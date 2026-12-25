// Temporary. without.mjs preview|box: takes one of the two scrolls out of the studio's code; ends with an error if the code is not there.
import { readFileSync, writeFileSync } from "node:fs";
const cut = (file, ...parts) => {
  let s = readFileSync(file, "utf8");
  for (const p of parts) { const next = s.replace(p, ""); if (next === s) throw new Error(`${p} is not in ${file}`); s = next; }
  writeFileSync(file, s);
};
if (process.argv[2] === "preview") cut("apps/web/components/deck-preview.tsx", "if (web) bringIntoView(win, reveal);");
else cut("apps/web/components/slides-studio.tsx", "if (below <= room) box.scrollTop = 0;", /^  else if \(below < box\.scrollTop \+ 48.*$/m);
