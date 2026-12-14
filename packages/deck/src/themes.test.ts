import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { themeCss } from "./theme-css";
import { DEFAULT_THEME } from "./themes";

test("the metadata module carries no CSS", () => {
  const src = readFileSync(new URL("./themes.generated.ts", import.meta.url), "utf8");
  assert.ok(!src.includes("data-theme="));
});

test("themeCss returns the theme's own rules", () => {
  assert.ok(themeCss("signal").includes('[data-theme="signal"]'));
  assert.equal(themeCss("nope"), themeCss(DEFAULT_THEME));
});
