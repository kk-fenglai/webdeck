import test from "node:test";
import assert from "node:assert/strict";
import { bearerToken, hashToken, newToken } from "./api-tokens";

test("a token is recognised by its hash, and the stored parts do not give it away", () => {
  const { token, hash, prefix } = newToken();
  assert.equal(hashToken(token), hash);
  assert.ok(token.startsWith(prefix) && prefix.length < token.length / 3);
  assert.ok(!hash.includes(token.slice(prefix.length)));
  assert.notEqual(newToken().token, token);
});
test("only a bearer header carrying one of our tokens yields a token", () => {
  const { token } = newToken();
  assert.equal(bearerToken(`Bearer ${token}`), token);
  assert.equal(bearerToken(`bearer ${token}`), token);
  assert.equal(bearerToken("Bearer sk-something-else"), null);
  assert.equal(bearerToken(token), null);
  assert.equal(bearerToken(null), null);
});
