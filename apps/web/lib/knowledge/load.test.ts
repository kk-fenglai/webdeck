import "../connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { approvedCards } from "./load";

test("only the company's own, reviewed cards are read, also when they are asked for by id", () => {
  const all = approvedCards("org-1").toSQL();
  assert.match(all.sql, /where \("product_cards"\."org_id" = \$1 and "product_cards"\."approved" = \$2\)/);
  assert.deepEqual(all.params, ["org-1", true]);
  const some = approvedCards("org-1", ["c1", "c2"]).toSQL();
  assert.match(some.sql, /"org_id" = \$1 and "product_cards"\."approved" = \$2 and "product_cards"\."id" in \(\$3, \$4\)/);
  assert.deepEqual(some.params, ["org-1", true, "c1", "c2"]);
});
