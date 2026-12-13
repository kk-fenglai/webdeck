import test from "node:test";
import assert from "node:assert/strict";
import { dictConflicts } from "./index";

test("no key has two different English translations", () => assert.deepEqual(dictConflicts(), []));
