import test from "node:test";
import assert from "node:assert/strict";
import { pickLang } from "./langs";

const ui = (accept: string | null) => pickLang(["en", "zh"], null, undefined, accept);

test("a browser's first known language decides, whatever its region", () => {
  assert.equal(ui("zh-CN,zh;q=0.9,en;q=0.8"), "zh");
  assert.equal(ui("zh-Hant-TW,zh;q=0.9"), "zh");
  assert.equal(ui("de-DE,de;q=0.9,zh;q=0.8,en;q=0.7"), "zh");
  assert.equal(ui("en-US,en;q=0.9,zh;q=0.8"), "en");
});

test("a browser that names neither language gets English", () => {
  for (const accept of ["de-DE,de;q=0.9", "*", "", null]) assert.equal(ui(accept), "en", String(accept));
});
