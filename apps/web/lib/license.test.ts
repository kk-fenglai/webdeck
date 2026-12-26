// What we say about our license: LICENSE, the packages and the home page name the same one.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(root + path, "utf8").replace(/\r\n/g, "\n");

const SPDX = "PolyForm-Noncommercial-1.0.0";
/** Of the official text, https://github.com/polyformproject/polyform-licenses/blob/1.0.0/PolyForm-Noncommercial-1.0.0.md */
const TEXT_SHA256 = "c0ea4a896d2c8c394b29f9427589996db826cd501c512279ff0ed3ef48fabbe5";

test("LICENSE is our notice and then the official text, unchanged", () => {
  const [, notice, text] = read("LICENSE").match(/^([^\n]*)\n\n([^]*)$/)!;
  assert.match(notice, /^Required Notice: Copyright \d{4} kk-fenglai \(https:\/\/github\.com\/kk-fenglai\/webdeck\)$/);
  assert.equal(createHash("sha256").update(text).digest("hex"), TEXT_SHA256);
});

test("the root package and its lock name that license", () => {
  assert.equal(JSON.parse(read("package.json")).license, SPDX);
  assert.equal(JSON.parse(read("package-lock.json")).packages[""].license, SPDX);
});

/** Says that something is open source or under MIT. The credit for the adapted themes names its holder and is not about Allpage. */
const claimsOpen = (words: string) => (/开源|open[- ]?source/i.test(words) || /\bMIT\b/.test(words)) && !/© Zara Zhang/.test(words);

test("no words of the interface, in Chinese or English, say that Allpage is open source or under MIT", () => {
  const dicts = readdirSync(`${root}apps/web/lib/i18n/dict`).filter((f) => f.endsWith(".ts")).map((f) => `apps/web/lib/i18n/dict/${f}`);
  assert.ok(dicts.includes("apps/web/lib/i18n/dict/landing.ts"));
  const said = [...dicts, "apps/web/components/landing/landing.tsx", "apps/web/app/page.tsx", "apps/web/lib/guides.ts"]
    .flatMap((path) => read(path).split("\n").filter(claimsOpen).map((line) => `${path}: ${line.trim()}`));
  assert.deepEqual(said, []);
});

test("a claim of our own is found, and the notice of someone else is not one", () => {
  for (const words of ["开源 · MIT", "Open source · MIT", "MIT licence", "The format is open-source", "© 2026 Allpage, MIT"]) assert.ok(claimsOpen(words), words);
  for (const words of ["部分主题改编自 beautiful-html-templates（MIT，© Zara Zhang）", "Some themes are adapted from beautiful-html-templates (MIT, © Zara Zhang)", "Lieferung mit Rechnung"]) assert.ok(!claimsOpen(words), words);
});
