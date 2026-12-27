import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/migrate-if-db.mjs", import.meta.url));

/** The real script, with an `npx` that only says what it was asked to run. Nothing else is on its PATH, and the address answers nothing. */
function build(env: Record<string, string>, npxExit = 0) {
  const bin = mkdtempSync(join(tmpdir(), "npx-")), npx = join(bin, "npx");
  writeFileSync(npx, `#!/bin/sh\necho "RAN $*"\nexit ${npxExit}\n`);
  chmodSync(npx, 0o755);
  const { status, stdout, stderr } = spawnSync(process.execPath, [script], { encoding: "utf8", env: { PATH: bin, ...env } as unknown as NodeJS.ProcessEnv });
  return { status, migrated: stdout.includes("RAN drizzle-kit migrate"), says: stdout + stderr };
}
const db = { DATABASE_URL: "postgres://build:build@127.0.0.1:1/none" };
const vercel = (env: string) => ({ ...db, VERCEL: "1", VERCEL_ENV: env });

for (const [name, env, migrated, says] of [
  ["not on Vercel", db, true, /RAN/],
  ["not on Vercel, whatever VERCEL_ENV says", { ...db, VERCEL_ENV: "preview" }, true, /RAN/],
  ["without a database", {}, false, /DATABASE_URL not set/],
  ["SKIP_MIGRATE", { ...db, SKIP_MIGRATE: "1" }, false, /SKIP_MIGRATE=1/],
  ["production", vercel("production"), true, /RAN/],
  ["production without a database", { VERCEL: "1", VERCEL_ENV: "production" }, false, /DATABASE_URL not set/],
  ["preview", vercel("preview"), false, /VERCEL_ENV is preview, not production/],
  ["development", vercel("development"), false, /VERCEL_ENV is development, not production/],
  ["preview that says its database is its own", { ...vercel("preview"), PREVIEW_MIGRATE: "1" }, true, /RAN/],
  ["preview with another value than 1", { ...vercel("preview"), PREVIEW_MIGRATE: "true" }, false, /PREVIEW_MIGRATE is not 1/],
  ["SKIP_MIGRATE comes before production", { ...vercel("production"), SKIP_MIGRATE: "1" }, false, /SKIP_MIGRATE=1/],
  ["SKIP_MIGRATE comes before PREVIEW_MIGRATE", { ...vercel("preview"), PREVIEW_MIGRATE: "1", SKIP_MIGRATE: "1" }, false, /SKIP_MIGRATE=1/],
  ["SKIP_MIGRATE comes before a missing VERCEL_ENV", { ...db, VERCEL: "1", SKIP_MIGRATE: "1" }, false, /SKIP_MIGRATE=1/],
] as [string, Record<string, string>, boolean, RegExp][]) test(`migrations before a build: ${name}`, () => {
  const said = build(env);
  assert.deepEqual({ status: said.status, migrated: said.migrated }, { status: 0, migrated }, said.says);
  assert.match(said.says, says);
});

test("a Vercel build that cannot tell its environment fails and says why", () => {
  for (const env of [{ ...db, VERCEL: "1" }, { ...db, VERCEL: "1", VERCEL_ENV: "" }, { ...db, VERCEL: "1", PREVIEW_MIGRATE: "1" }]) {
    const said = build(env);
    assert.deepEqual({ status: said.status, migrated: said.migrated }, { status: 1, migrated: false });
    assert.match(said.says, /VERCEL_ENV is not set/);
  }
});
test("a migration that fails stops the build", () => assert.equal(build(vercel("production"), 1).status, 1));
