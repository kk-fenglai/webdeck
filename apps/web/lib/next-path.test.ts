import test from "node:test";
import assert from "node:assert/strict";
import { loginUrl, safeNext } from "./next-path";

test("a path on this site is kept with its query", () => {
  assert.equal(safeNext("/slides/abc?tab=analytics"), "/slides/abc?tab=analytics");
  assert.equal(safeNext("/onboarding?invite=t0k"), "/onboarding?invite=t0k");
  assert.equal(safeNext("/slides/abc?from=//x#page-2"), "/slides/abc?from=//x#page-2");
});

test("anything that would leave the site, or nothing, goes to /home", () => {
  for (const v of [undefined, null, "", "home", "https://evil.test/x", "//evil.test", "/\\evil.test", "/\t/evil.test", "javascript:alert(1)",
    "/.//evil.example", "/x/..//evil.example", "/%2e//evil.example"]) {
    assert.equal(safeNext(v), "/home", String(v));
  }
});

test("the sign-in address carries the page to come back to", () => {
  assert.equal(loginUrl("/slides/abc?tab=analytics"), "/login?next=%2Fslides%2Fabc%3Ftab%3Danalytics");
  assert.equal(loginUrl("/slides/abc", { mode: "register" }), "/login?mode=register&next=%2Fslides%2Fabc");
  assert.equal(loginUrl("/home"), "/login");
  assert.equal(loginUrl(null), "/login");
});
