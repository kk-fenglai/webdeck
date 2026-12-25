import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const json = (path: string) => JSON.parse(readFileSync(at(path), "utf8"));

const FOLDER = "apps/web/vendor/xlsx";
const readme = readFileSync(at(`${FOLDER}/README.md`), "utf8");
const said = (pattern: RegExp) => readme.match(pattern)?.[1] ?? assert.fail(`${FOLDER}/README.md does not say ${pattern}`);
const version = said(/^# xlsx \(SheetJS\) (\S+)$/m);
const file = `${FOLDER}/xlsx-${version}.tgz`;

describe(`the spreadsheet library kept in ${FOLDER}`, () => {
  test("is the package its README describes, and the only one there", () => {
    assert.deepEqual(readdirSync(at(FOLDER)).filter((name) => name.endsWith(".tgz")), [`xlsx-${version}.tgz`]);
    const bytes = readFileSync(at(file));
    for (const name of ["sha256", "sha512"]) {
      assert.equal(createHash(name).update(bytes).digest("hex"), said(new RegExp(`^- ${name}: \`([0-9a-f]+)\`$`, "m")), `${file} is not the file whose ${name} the README gives`);
    }
  });

  test("is what the lock file installs, once", () => {
    const { packages } = json("package-lock.json");
    const copies = Object.keys(packages).filter((path) => /(^|\/)node_modules\/xlsx$/.test(path));
    assert.deepEqual(copies, ["node_modules/xlsx"]);
    const { resolved, integrity } = packages[copies[0]];
    const sha512 = Buffer.from(said(/^- sha512: `([0-9a-f]+)`$/m), "hex").toString("base64");
    assert.deepEqual({ version: packages[copies[0]].version, resolved, integrity }, { version, resolved: `file:${file}`, integrity: `sha512-${sha512}` });
  });

  test("is what the site loads", async () => {
    const loaded = await import("xlsx");
    assert.equal(loaded.version, version, "node_modules has another version: run npm ci");
  });
});
