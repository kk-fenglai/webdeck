import { test } from "node:test";
import assert from "node:assert/strict";
import { checkEmailChange, hashEmailToken, isEmail, newEmailChange, normalizeEmail, EMAIL_CHANGE_TTL_MS } from "./account";

const now = new Date("2026-12-12T10:00:00Z");

test("a new email change is found again by hashing the token from the link", () => {
  const c = newEmailChange(now);
  assert.equal(hashEmailToken(c.token), c.hash);
  assert.notEqual(c.token, c.hash);
  assert.equal(c.expiresAt.getTime() - now.getTime(), EMAIL_CHANGE_TTL_MS);
});

test("two changes never share a token", () => {
  assert.notEqual(newEmailChange(now).token, newEmailChange(now).token);
});

test("a pending change applies until it expires", () => {
  const { expiresAt } = newEmailChange(now);
  const row = { pendingEmail: "new@example.com", pendingEmailExpires: expiresAt, passwordHash: "set" };
  assert.equal(checkEmailChange(row, now), "ok");
  assert.equal(checkEmailChange(row, new Date(expiresAt.getTime() + 1)), "expired");
  assert.equal(checkEmailChange({ ...row, passwordHash: null }, now), "no-password");
});

test("a link nothing was stored for is invalid, and one whose change was made says so", () => {
  assert.equal(checkEmailChange(undefined, now), "invalid");
  assert.equal(checkEmailChange({ pendingEmail: null, pendingEmailExpires: null, passwordHash: "set" }, now), "changed");
});

test("emails are compared trimmed and lower-cased", () => {
  assert.equal(normalizeEmail("  Lin.Wei@Example.COM "), "lin.wei@example.com");
  assert.ok(isEmail("lin@example.com"));
  assert.ok(!isEmail("lin@example"));
  assert.ok(!isEmail("not an email"));
});
