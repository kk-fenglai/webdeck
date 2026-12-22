// The database driver the server uses, with nobody listening at the address.
process.env.DATABASE_URL = "postgres://nobody@127.0.0.1:1/none";
import test from "node:test";
import assert from "node:assert/strict";
import { format } from "node:util";

test("a failed query nobody caught prints its codes and where it was, not the query or its values", async () => {
  const [{ db }, { deckMessages }] = await Promise.all([import("./index"), import("./schema")]);
  const e = await db.insert(deckMessages).values({ deckId: "d", role: "user", content: "MARK-request" }).then(() => assert.fail("did not throw"), (e: Error) => e);
  assert.match(e.message, /MARK-request/, "the error itself carries the content");
  for (const printed of [format("⨯", e), format(new Error("outer", { cause: e })), format({ e })]) {
    assert.doesNotMatch(printed, /MARK|insert into|params/);
    assert.match(printed, /DrizzleQueryError.*ECONNREFUSED/);
  }
});
