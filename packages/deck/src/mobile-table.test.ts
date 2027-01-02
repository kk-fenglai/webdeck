import test from "node:test";
import assert from "node:assert/strict";
import { RUNTIME_CSS, RUNTIME_JS } from "./runtime.generated";

/** Extracts the body of `@media screen and (max-width: 760px) { ... }` blocks from `css`. */
function phoneMedia(css: string): string {
  const parts: string[] = [];
  const re = /@media\s+screen\s+and\s+\(max-width:\s*760px\)\s*\{/g;
  for (let m; (m = re.exec(css)); ) {
    let i = m.index + m[0].length, depth = 1;
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    parts.push(css.slice(m.index + m[0].length, i - 1));
  }
  return parts.join("\n");
}

/** Strips `@media screen and (max-width: 760px) { ... }` blocks so we can verify desktop/present/print have no stack rules. */
function outsidePhoneMedia(css: string): string {
  let out = "", at = 0;
  const re = /@media\s+screen\s+and\s+\(max-width:\s*760px\)\s*\{/g;
  for (let m; (m = re.exec(css)); ) {
    out += css.slice(at, m.index);
    let i = m.index + m[0].length, depth = 1;
    for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    at = i;
  }
  return out + css.slice(at);
}

test("mobile stacked table CSS lives only inside @media screen and (max-width: 760px) for body.wd-web", () => {
  const phone = phoneMedia(RUNTIME_CSS);
  assert.match(phone, /body\.wd-web\s+\.slide\s+table\.wd-stack\b/, "expected body.wd-web .slide table.wd-stack rule in phone media query");
  assert.match(phone, /table\.wd-stack\s+tr\.wd-head/, "expected header row hidden when stacked");
  assert.match(phone, /table\.wd-stack\s+tbody\s+tr:not\(\.wd-fold\)/, "expected folded rows to stay hidden when stacked");
  assert.match(phone, /content:\s*attr\(data-label\)/, "expected stacked cells to display column labels via attr(data-label)");
  assert.match(phone, /td\.wd-empty\s*\{\s*display:\s*none/, "expected empty cells to be hidden in stacked cards");

  // Long text values (.wd-v) and long URLs (including inline-block theme links) must wrap inside stacked cells without widening the page.
  assert.match(phone, /table:not\(\.wd-stack\)\s+td\s+\.wd-v/, "expected td .wd-v nowrap to exclude stacked tables so long text values wrap");
  assert.doesNotMatch(phone, /\.slide\s+td\s+\.wd-v\b/, "stacked tables must not inherit nowrap on td .wd-v");
  assert.match(phone, /table\.wd-stack\s+td:first-child[\s\S]*overflow-wrap:\s*anywhere/, "expected stacked cells to break long unbreakable text");
  assert.match(phone, /table\.wd-stack\s+td\s+a\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/, "expected links in stacked cells to stay within cell width and wrap");

  const rest = outsidePhoneMedia(RUNTIME_CSS);
  assert.ok(!rest.includes("wd-stack"), "stacked table CSS must not apply outside @media screen and (max-width: 760px) (desktop/present/print)");
});

test("runtime JS stacks wide tables with headers into vertical cards on phone instead of forcing horizontal scroll", () => {
  assert.match(RUNTIME_JS, /wd-stack/, "expected runtime JS to add wd-stack class for wide tables");
  assert.match(RUNTIME_JS, /data-label/, "expected runtime JS to set data-label from header cells");
  assert.match(RUNTIME_JS, /wd-empty/, "expected runtime JS to mark empty cells with wd-empty");
  assert.match(RUNTIME_JS, /t\.tHead\s*&&\s*t\.tHead\.rows\.length\s*>\s*1/, "expected stackTable to fall back to scrolling when thead has multiple rows");
  assert.match(RUNTIME_JS, /!t\.rows\[i\]\.querySelector\("td"\)/, "expected stackTable to fall back to scrolling when additional header rows exist");
  assert.match(RUNTIME_JS, /!cell\.closest\("\.wd-stack"\)/, "expected keepTogether to still protect short numbers and units inside .wd-v in stacked tables");
});
