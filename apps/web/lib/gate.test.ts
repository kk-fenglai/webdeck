import test from "node:test";
import assert from "node:assert/strict";
import { emailGate, passwordGate, readerGate, unavailable } from "./gate";
import { gateToken } from "./crypto";

const o = { title: "T", company: "Acme" };

test("gate pages name what the link opens", () => {
  assert.match(passwordGate({ ...o, kind: "page" }), /This page is password protected\. 此页面需要密码查看。/);
  assert.match(emailGate({ ...o, kind: "slides" }), /to view this deck\./);
  assert.match(unavailable({ company: "Acme", reason: "revoked", kind: "page" }), /This page is no longer available\.<\/h1><p>此页面已被发布者撤回。/);
  assert.match(unavailable({ company: "Acme", reason: "missing", kind: "page" }), /找不到这个页面。/);
});

test("slides are the default wording", () => {
  assert.match(passwordGate(o), /This deck is password protected\. 此幻灯片需要密码查看。/);
  assert.match(emailGate(o), /to view this deck\./);
  assert.match(unavailable({ company: "Acme", reason: "revoked", kind: "slides" }), /此幻灯片已被发布者撤回。/);
  assert.match(unavailable({ company: "WebDeck", reason: "missing" }), /找不到这份幻灯片。/);
  for (const html of [passwordGate({ ...o, kind: "page" }), unavailable({ company: "Acme", reason: "expired", kind: "page" })]) assert.doesNotMatch(html, /幻灯片|deck/);
});

test("readerGate asks for the password, then the email, by the cookies the gate form sets", async () => {
  const pub = { passwordHash: "salt$hash", requireEmail: true };
  const jar = (c: Record<string, string>) => (name: string) => c[name];
  const passed = await gateToken("abc", pub.passwordHash);
  assert.deepEqual(await readerGate("abc", pub, jar({})), { blocked: "password" });
  assert.deepEqual(await readerGate("abc", pub, jar({ wd_g_abc: "wrong", wd_e_abc: "a@b.c" })), { blocked: "password" });
  assert.deepEqual(await readerGate("abc", pub, jar({ wd_g_xyz: passed, wd_e_abc: "a@b.c" })), { blocked: "password" });
  assert.deepEqual(await readerGate("abc", pub, jar({ wd_g_abc: passed })), { blocked: "email" });
  assert.deepEqual(await readerGate("abc", pub, jar({ wd_g_abc: passed, wd_e_abc: "a@b.c" })), { blocked: null, email: "a@b.c" });
  assert.deepEqual(await readerGate("abc", { passwordHash: null, requireEmail: false }, jar({})), { blocked: null, email: null });
});
