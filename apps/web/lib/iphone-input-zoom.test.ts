// iPhone WebKit zooms the whole page when a user focuses a form control whose computed font-size is below 16px.
// These checks guard the single touch-pointer rule in globals.css, the two isolated styles it cannot reach
// (deck-editing's iframe toolbar and survey's shadow root), and the rule against disabling pinch-zoom.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { SURVEY_RUNTIME } from "./pages/survey";

const WEB_ROOT = join(import.meta.dirname, "..");

/** Removes `@layer ... { ... }` blocks so callers can inspect only unlayered CSS rules. */
function stripAtLayers(css: string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    if (css.startsWith("@layer", i)) {
      const open = css.indexOf("{", i);
      const semi = css.indexOf(";", i);
      if (semi !== -1 && (open === -1 || semi < open)) {
        i = semi + 1;
        continue;
      }
      if (open !== -1) {
        let depth = 1;
        let j = open + 1;
        while (j < css.length && depth > 0) {
          if (css[j] === "{") depth++;
          else if (css[j] === "}") depth--;
          j++;
        }
        i = j;
        continue;
      }
    }
    out += css[i++];
  }
  return out;
}

/** Extracts the body of every `@media (pointer: coarse)` block. */
function coarseMediaBlocks(css: string): string[] {
  const blocks: string[] = [];
  const re = /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    let depth = 1;
    let j = m.index + m[0].length;
    while (j < css.length && depth > 0) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    blocks.push(css.slice(m.index + m[0].length, j - 1));
  }
  return blocks;
}

function walkTsFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === "vendor") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkTsFiles(full, acc);
    else if (/\.(ts|tsx|mjs|js)$/.test(name) && !name.endsWith(".test.ts")) acc.push(full);
  }
  return acc;
}

test("globals.css sets 16px on touch form controls outside @layer", () => {
  const css = readFileSync(join(WEB_ROOT, "app/globals.css"), "utf8");
  const unlayered = stripAtLayers(css);
  const blocks = coarseMediaBlocks(unlayered);
  assert.ok(blocks.length > 0, "expected an unlayered @media (pointer: coarse) block in globals.css");
  const joined = blocks.join("\n");
  assert.match(joined, /input:not\(\s*\[type="checkbox"\]\s*,\s*\[type="radio"\]\s*\)/);
  assert.match(joined, /\bselect\b/);
  assert.match(joined, /\btextarea\b/);
  assert.match(joined, /font-size\s*:\s*16px/);
});

test("deck-editing.ts link URL input is at least 16px on coarse pointers", () => {
  const src = readFileSync(join(WEB_ROOT, "components/deck-editing.ts"), "utf8");
  const blocks = coarseMediaBlocks(src);
  assert.ok(blocks.length > 0, "expected @media (pointer: coarse) in deck-editing.ts");
  assert.match(blocks.join("\n"), /\.wd-edit-bar\s+input\s*\{[^}]*font-size\s*:\s*(1[6-9]|[2-9]\d)px/);
});

test("survey.ts name input is at least 16px on coarse pointers even when page body is smaller", () => {
  const blocks = coarseMediaBlocks(SURVEY_RUNTIME);
  assert.ok(blocks.length > 0, "expected @media (pointer: coarse) in survey RUNTIME_CSS");
  const joined = blocks.join("\n");
  assert.match(joined, /input\s*\{[^}]*font-size\s*:\s*(max\([^)]*16px[^)]*\)|(1[6-9]|[2-9]\d)px)/);
});

test("no viewport configuration disables pinch-zoom", () => {
  const bad = /(maximum-scale\s*=\s*1\b|user-scalable\s*=\s*(no|0)\b|maximumScale\s*:\s*1\b|userScalable\s*:\s*false\b)/i;
  for (const file of walkTsFiles(WEB_ROOT)) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, bad, `zoom-disabling viewport config found in ${file}`);
  }
});
