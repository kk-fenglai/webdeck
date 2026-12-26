import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("GitHub checks pull requests, and main only by hand (docs/deploy-vercel.md)", () => {
  const workflow = readFileSync(new URL("../../../.github/workflows/check.yml", import.meta.url), "utf8");
  const on = workflow.match(/^on:\n((?:[ #].*\n|\n)+)/m)?.[1] ?? "";
  assert.deepEqual([...on.matchAll(/^ {2}(\w+):/gm)].map(([, event]) => event).sort(), ["pull_request", "workflow_dispatch"]);
});
