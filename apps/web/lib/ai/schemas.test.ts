import assert from "node:assert/strict";
import { test } from "node:test";
import { zodResponseFormat } from "openai/helpers/zod";
import * as schemas from "./schemas";

// https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules#unsupported-features
const REFUSED = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "oneOf", "not", "maxItems", "uniqueItems"];

for (const [name, schema] of Object.entries(schemas)) {
  test(`${name} asks for nothing that Claude refuses in a schema`, () => {
    const keys = new Set<string>();
    JSON.stringify(zodResponseFormat(schema, "x"), (key, value) => { keys.add(key); return value; });
    assert.deepEqual(REFUSED.filter((k) => keys.has(k)), []);
  });
}
