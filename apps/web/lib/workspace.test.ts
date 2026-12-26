import "./connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";

import { personalSpaceName } from "./workspace";

test("a personal space carries the person's name", () => {
  assert.equal(personalSpaceName(" Lin Wei ", "en"), "Lin Wei");
});

test("without a name it is neutral, in the language of the person", () => {
  for (const name of [null, "", "  "]) {
    assert.equal(personalSpaceName(name, "zh"), "Allpage 用户");
    assert.equal(personalSpaceName(name, "en"), "Allpage user");
  }
});
