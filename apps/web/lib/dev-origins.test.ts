import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const READ = 'import("./apps/web/next.config.ts").then(({ default: c }) => console.log(JSON.stringify((c.default ?? c).allowedDevOrigins)))';
const origins = (DEV_ORIGINS?: string) => {
  const env = { ...process.env, DEV_ORIGINS };
  if (DEV_ORIGINS === undefined) delete env.DEV_ORIGINS;
  return JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "-e", READ], { cwd: fileURLToPath(new URL("../../../", import.meta.url)), env, encoding: "utf8" }));
};

test("the dev server is opened through localhost alone unless DEV_ORIGINS names more hosts", () => {
  assert.deepEqual(origins(), []);
  assert.deepEqual(origins(""), []);
  assert.deepEqual(origins("100.64.0.1, dev.example.com,"), ["100.64.0.1", "dev.example.com"]);
});
