import test from "node:test";
import assert from "node:assert/strict";
import { unstable_doesMiddlewareMatch as goesThrough } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { config, proxy } from "../proxy";
import { loginUrl, PATH_HEADER, safeCallback, safeNext } from "./next-path";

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

for (const path of ["/invite\\7", "/\\evil.com", "/invite 7", "/invite\t7", "/invite\n7"]) {
  test("callbacks reject raw whitespace or backslashes in " + JSON.stringify(path), () => {
    const site = "https://same.site";
    assert.equal(safeCallback(site + path, site), "/home");
    assert.equal(safeCallback(path, site), "/home");
  });
}

test("callbacks reject non-HTTP schemes", () => {
  for (const url of ["javascript:alert(1)", "ftp://same.site/x", "data:text/html,hello"]) {
    assert.equal(safeCallback(url, "https://same.site"), "/home", url);
  }
});

test("callbacks preserve encoded query values and the fragment", () => {
  const site = "https://same.site", path = "/invite/7?from=a%2Fb&q=a%20b#join";
  assert.equal(safeCallback(path, site), path);
  assert.equal(safeCallback(site + path, site), path);
});

test("the sign-in address carries the page to come back to", () => {
  assert.equal(loginUrl("/slides/abc?tab=analytics"), "/login?next=%2Fslides%2Fabc%3Ftab%3Danalytics");
  assert.equal(loginUrl("/slides/abc", { mode: "register" }), "/login?mode=register&next=%2Fslides%2Fabc");
  assert.equal(loginUrl("/home"), "/login");
  assert.equal(loginUrl(null), "/login");
});

test("an action that Next passes on to another page still says which page it was sent from", () => {
  const from = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`http://localhost:3000${path}`, { method: "POST", headers })).headers.get(`x-middleware-request-${PATH_HEADER}`);
  const page = "/slides/abc?tab=text";
  assert.equal(from(page), page);
  assert.equal(from("/slides/new", { [PATH_HEADER]: page, "x-action-forwarded": "1" }), page);
  assert.equal(from("/slides/new", { [PATH_HEADER]: page }), "/slides/new", "only then");
  assert.equal(from("/slides/new", { "x-action-forwarded": "1" }), "/slides/new");
});

test("an action sent from the sign-in page, as a studio does on its way there, says which page signing in leads back to", () => {
  const page = "/slides/abc?tab=text", login = `http://localhost:3000${loginUrl(page)}`;
  const from = (url: string) => proxy(new NextRequest(url, { method: "POST", headers: { "next-action": "a" } })).headers.get(`x-middleware-request-${PATH_HEADER}`);
  assert.equal(goesThrough({ config, url: login, headers: { "next-action": "a" } }), true);
  assert.equal(from(login), page);
  assert.equal(loginUrl(from("http://localhost:3000/login")), "/login");
  assert.equal(goesThrough({ config, url: login }), false, "the page itself has no address of its own to tell");
});
