import test from "node:test";
import assert from "node:assert/strict";
import { unlinkedAttachments } from "./content";

test("unlinkedAttachments lists ids not linked to the report", () => {
  assert.deepEqual(unlinkedAttachments(["a", "b", "c"], ["a", "c"]), ["b"]);
  assert.deepEqual(unlinkedAttachments([], ["a"]), []);
});
