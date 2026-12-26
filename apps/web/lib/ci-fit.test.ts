import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changedFiles, needed } from "../../../scripts/ci-fit.mjs";

test("the check of what fits runs for a change that can break it", () => {
  for (const file of ["runtime/webdeck.css", "apps/web/lib/pages/paper.ts", "apps/web/lib/pages/phone.ts", "themes/vellum/theme.css", "packages/deck/src/markdown.ts", "scripts/verify-fit.ts", "scripts/verify-fit-paper.ts", "apps/web/lib/slides/frame.ts", "apps/web/lib/slides/pdf.ts", "scripts/ci-fit.mjs", "package-lock.json", ".github/workflows/check.yml"]) assert.equal(needed(["README.md", file]), true, file);
});
test("and not for others", () => {
  assert.equal(needed(["apps/web/lib/runtime/x.ts", "docs/themes/a.md", "apps/web/package-lock.json", "scripts/verify-fit.ts.md"]), false);
  assert.equal(needed([]), false);
});
test("when git cannot say what changed, it runs", () => {
  assert.equal(changedFiles("HEAD", mkdtempSync(join(tmpdir(), "no-git-"))), null);
  assert.equal(needed(null), true);
});
