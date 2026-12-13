#!/usr/bin/env node
// Lists every place apps/web still treats "report" or "proposal" as a deck kind, or links to /reports/ or /decks/ pages.
// The slides merge is done when this prints 0. A line that means something else (knowledge_files.purpose,
// generations.kind) carries the marker `kind-audit:ok` with its reason.
// Usage: node scripts/kind-audit.mjs [--list]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../apps/web/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const DIRS = ["app", "components", "lib", "scripts"];
const KIND = /["'`](report|proposal)["'`]/;
const URL_RE = /\/(reports|decks)(\/|\?|["'`]|$)/;
const API_DECKS = /\/api\/decks\//; // shared deck APIs (preview, pdf, cover) keep their path

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(ts|tsx|mjs)$/.test(name)) yield p;
  }
}

const hits = [];
for (const d of DIRS) {
  for (const f of files(join(ROOT, d))) {
    readFileSync(f, "utf8").split(/\r?\n/).forEach((line, i) => {
      if (line.includes("kind-audit:ok")) return;
      const url = URL_RE.test(line.replace(API_DECKS, ""));
      if (KIND.test(line) || url) hits.push(`${relative(ROOT, f).replaceAll("\\", "/")}:${i + 1}: ${line.trim().slice(0, 140)}`);
    });
  }
}
// Route folders named after the old kinds count too.
for (const d of ["app/(admin)/reports", "app/(admin)/decks", "app/(studio)/reports", "app/(studio)/decks", "app/api/reports"]) {
  try { statSync(join(ROOT, d)); hits.push(`${d}/: old route folder`); } catch { /* gone */ }
}

if (process.argv.includes("--list")) for (const h of hits) console.log(h);
const byFile = new Map();
for (const h of hits) { const f = h.split(":")[0]; byFile.set(f, (byFile.get(f) ?? 0) + 1); }
console.log(`kind-audit: ${hits.length} lines in ${byFile.size} files`);
process.exit(0);
