import test from "node:test";
import assert from "node:assert/strict";
import { emailGate, passwordGate, unavailable } from "./gate";

const o = { title: "T", company: "Acme" };

test("gate pages name what the link opens", () => {
  assert.match(passwordGate({ ...o, kind: "page" }), /This page is password protected\. 此页面需要密码查看。/);
  assert.match(emailGate({ ...o, kind: "report" }), /to view this report\./);
  assert.match(unavailable({ company: "Acme", reason: "revoked", kind: "page" }), /This page is no longer available\.<\/h1><p>此页面已被发布者撤回。/);
  assert.match(unavailable({ company: "Acme", reason: "missing", kind: "page" }), /找不到这个页面。/);
});

test("proposals keep their wording", () => {
  assert.match(passwordGate(o), /This proposal is password protected\. 此方案需要密码查看。/);
  assert.match(emailGate(o), /to view this proposal\./);
  assert.match(unavailable({ company: "Acme", reason: "revoked", kind: "proposal" }), /此方案已被发布者撤回。/);
  assert.match(unavailable({ company: "WebDeck", reason: "missing" }), /找不到这份方案。/);
  for (const html of [passwordGate({ ...o, kind: "page" }), unavailable({ company: "Acme", reason: "expired", kind: "page" })]) assert.doesNotMatch(html, /方案|proposal/);
});
