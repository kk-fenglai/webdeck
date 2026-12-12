import test from "node:test";
import assert from "node:assert/strict";
import { isNeonUrl } from "./driver";

test("isNeonUrl picks Neon hosts and leaves other Postgres URLs to node-postgres", () => {
  assert.equal(isNeonUrl("postgres://u:p@ep-cool-1.us-east-2.aws.neon.tech/db?sslmode=require"), true);
  assert.equal(isNeonUrl("postgres://u:p@db.localtest.neon.build:5432/db"), true);
  assert.equal(isNeonUrl("postgres://u:p@localhost:5432/webdeck"), false);
  assert.equal(isNeonUrl("postgres://u:p@rm-xyz.pg.rds.aliyuncs.com:5432/db"), false);
});
