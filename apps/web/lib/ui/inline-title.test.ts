import test from "node:test";
import assert from "node:assert/strict";
import { prepareRename, TITLE_MAX_LENGTH } from "./inline-title";

test("empty or whitespace-only title reverts without saving", () => {
  assert.deepEqual(prepareRename("Q3 汇报", ""), { kind: "revert" });
  assert.deepEqual(prepareRename("Q3 汇报", "   \t\n  "), { kind: "revert" });
});

test("unchanged or whitespace-padded identical title skips saving", () => {
  assert.deepEqual(prepareRename("Q3 汇报", "Q3 汇报"), { kind: "noop" });
  assert.deepEqual(prepareRename("Q3 汇报", "  Q3 汇报  "), { kind: "noop" });
});

test("changed title trims, caps at max length, and produces FormSaved Edits", () => {
  assert.deepEqual(prepareRename("Q3 汇报", "  Q4 总结  "), {
    kind: "save",
    title: "Q4 总结",
    edits: { title: { was: "Q3 汇报", now: "Q4 总结" } },
  });

  const long = "a".repeat(TITLE_MAX_LENGTH + 25);
  const plan = prepareRename("Old", long);
  assert.equal(plan.kind, "save");
  assert.equal(plan.title.length, TITLE_MAX_LENGTH);
  assert.deepEqual(plan.edits, { title: { was: "Old", now: "a".repeat(TITLE_MAX_LENGTH) } });
});
