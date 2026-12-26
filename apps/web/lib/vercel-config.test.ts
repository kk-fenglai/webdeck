import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";

const rules: Record<string, boolean> = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).git?.deploymentEnabled ?? {};

/** As Vercel's documentation has it: patterns are minimatch, which is what Node's matchesGlob runs. A branch no rule names deploys, and so does one with a single `true` among its rules. */
function deploys(branch: string) {
  const said = Object.entries(rules).filter(([pattern]) => posix.matchesGlob(branch, pattern)).map(([, value]) => value);
  return said.length === 0 || said.includes(true);
}

test("a push to production deploys, and only that (docs/deploy-vercel.md)", () => {
  assert.equal(deploys("production"), true);
  for (const branch of ["main", "feat/x", "fix/x", "a/b/c", "walk/free-page-print", "dependabot/npm_and_yarn/x", "production-2", "x/production"]) assert.equal(deploys(branch), false, branch);
  assert.deepEqual(Object.keys(rules).filter((pattern) => rules[pattern]), ["production"]);
});
