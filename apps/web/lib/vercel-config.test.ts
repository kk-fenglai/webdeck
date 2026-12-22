import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("no push or merge deploys on its own: the owner deploys by hand (docs/deploy-vercel.md)", () => {
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  // Not an object of branch names: every branch it leaves out would deploy.
  assert.equal(config.git?.deploymentEnabled, false);
});
