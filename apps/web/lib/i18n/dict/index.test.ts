import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DICT, dictConflicts } from "./index";
import { THEME_TAGLINES } from "../../ui/theme-taglines";

test("no key has two different English translations", () => assert.deepEqual(dictConflicts(), []));

test("every theme is described in both languages", () => {
  for (const zh of Object.values(THEME_TAGLINES)) assert.ok(DICT[zh] && !/[一-鿿]/.test(DICT[zh]), zh);
});

test("every Chinese t() and msg() string in the app has English", () => {
  const web = fileURLToPath(new URL("../../../", import.meta.url));
  const files = execFileSync("git", ["ls-files", "app", "components", "lib"], { cwd: web, encoding: "utf8" }).split("\n")
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("/i18n/dict/") && !f.endsWith(".test.ts"));
  const missing = files.flatMap((f) => [...readFileSync(web + f, "utf8").matchAll(/\b(?:t|msg)\(\s*"((?:[^"\\]|\\.)*)"/g)]
    .map((m) => m[1]).filter((key) => /[一-鿿]/.test(key) && !DICT[key]).map((key) => `${f}: ${key}`));
  assert.deepEqual(missing, []);
});
