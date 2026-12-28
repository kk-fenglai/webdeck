import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { isNeonUrl, onlyReads } from "./driver";

test("isNeonUrl picks Neon hosts and leaves other Postgres URLs to node-postgres", () => {
  assert.equal(isNeonUrl("postgres://u:p@ep-cool-1.us-east-2.aws.neon.tech/db?sslmode=require"), true);
  assert.equal(isNeonUrl("postgres://u:p@db.localtest.neon.build:5432/db"), true);
  assert.equal(isNeonUrl("postgres://u:p@localhost:5432/webdeck"), false);
  assert.equal(isNeonUrl("postgres://u:p@rm-xyz.pg.rds.aliyuncs.com:5432/db"), false);
});

test("only a statement that certainly changes nothing counts as a read", () => {
  for (const read of ['select "id", "updated_at", "deleted" from "users" where "id" = $1', "  SELECT 1", "with x as (select 1) select * from x", "select count(*)::int from decks"]) assert.ok(onlyReads(read), read);
  for (const write of ['insert into "users" values ($1)', "update users set a = 1", "delete from users", "with x as (insert into a values (1) returning *) select * from x", "WITH x AS (UPDATE a SET b = 1 RETURNING *) SELECT * FROM x",
    "with x as (\ndelete\nfrom a) select 1", "select * into b from a", "select nextval('s')", "select 1; delete from users", "/* select */ truncate users", "begin", ""]) assert.ok(!onlyReads(write), write);
});

test("a call of one of our own functions counts as a write, unless it is a trigger, which nobody can call", () => {
  const dir = new URL("../../drizzle/", import.meta.url);
  const made = readdirSync(dir).filter((f) => f.endsWith(".sql")).flatMap((f) => [...readFileSync(new URL(f, dir), "utf8").matchAll(/create (?:or replace )?function\s+"?(\w+)"?[^$]*?\$\$/gi)]);
  const callable = made.filter(([head]) => !/returns trigger/i.test(head)).map(([, name]) => name);
  assert.ok(callable.length >= 2);
  for (const name of callable) assert.ok(!onlyReads(`select * from "${name}"($1)`), `${name} belongs in WRITES of driver.ts, or here when it only reads`);
});
