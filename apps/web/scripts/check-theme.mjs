import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { themeViolations } from "../lib/ui/theme-rules.ts";

const root = resolve(import.meta.dirname, "..");
// Landing and public pages keep their own palette; the rest is non-workspace content (emails, deck/report themes) or the lint rules themselves.
const SKIP = [
  "components/landing/", "app/p/",
  "lib/auth.ts", "lib/notify.ts", "lib/gate.ts", "lib/langs.ts", "lib/brand-defaults.ts",
  "lib/reports/sharing.ts", "lib/reports/sharing.test.ts", "lib/ui/theme-rules.ts", "lib/ui/theme-rules.test.ts",
];
const EXT = /\.(tsx|ts|css)$/;

function* walk(p) {
  const s = statSync(p);
  if (s.isDirectory()) {
    for (const name of readdirSync(p)) if (name !== "node_modules" && name !== ".next") yield* walk(join(p, name));
  } else if (EXT.test(p)) yield p;
}

// Regions fenced by /* theme-lint:off */ ... /* theme-lint:on */ (legacy landing styles) are blanked, keeping line numbers.
function blankOff(src) {
  let off = false;
  return src
    .split("\n")
    .map((l) => {
      if (l.includes("theme-lint:off")) { off = true; return ""; }
      if (l.includes("theme-lint:on")) { off = false; return ""; }
      return off ? "" : l;
    })
    .join("\n");
}

let bad = 0;
for (const arg of process.argv.slice(2)) {
  for (const file of walk(resolve(process.cwd(), arg))) {
    const rel = relative(root, file);
    if (SKIP.some((s) => rel.startsWith(s))) continue;
    for (const v of themeViolations(blankOff(readFileSync(file, "utf8")))) {
      console.log(`${rel}:${v.line} ${v.rule} ${v.match}`);
      bad++;
    }
  }
}
process.exit(bad ? 1 : 0);
