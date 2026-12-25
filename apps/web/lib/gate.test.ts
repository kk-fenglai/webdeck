import test from "node:test";
import assert from "node:assert/strict";
import { contrast, emailGate, gatePalette, passwordGate, readerGate, unavailable } from "./gate";
import { gateToken } from "./crypto";

const o = { title: "T", company: "Acme" };

test("gate pages name what the link opens", () => {
  const pw = passwordGate({ ...o, kind: "page" });
  assert.match(pw, /此页面需要密码查看。/);
  assert.match(pw, /This page is password protected\./);
  assert.match(emailGate({ ...o, kind: "slides" }), /to view this deck\./);
  const revoked = unavailable({ company: "Acme", reason: "revoked", kind: "page" });
  assert.match(revoked, /<h1>此页面已被发布者撤回<span class="en" lang="en">This page is no longer available<\/span><\/h1>/);
  assert.match(unavailable({ company: "Acme", reason: "missing", kind: "page" }), /找不到这个页面/);
});

test("slides are the default wording", () => {
  assert.match(passwordGate(o), /此幻灯片需要密码查看。/);
  assert.match(passwordGate(o), /This deck is password protected\./);
  assert.match(emailGate(o), /to view this deck\./);
  assert.match(unavailable({ company: "Acme", reason: "revoked", kind: "slides" }), /此幻灯片已被发布者撤回/);
  assert.match(unavailable({ company: "Allpage", reason: "missing" }), /找不到这份幻灯片/);
  for (const html of [passwordGate({ ...o, kind: "page" }), unavailable({ company: "Acme", reason: "expired", kind: "page" })]) assert.doesNotMatch(html, /幻灯片|deck/);
});

// theme-lint:off — sample brand colours
test("gate text stays readable on any brand colour", () => {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  for (const brand of ["#1f3a2e", "#ffffff", "#000000", "#777777", "#f2d24b", "#4a90e2", "#e11d48", "#fde68a", undefined]) {
    const p = gatePalette(brand);
    assert.ok(contrast(rgb(p.ink), rgb(p.bg)) >= 4.5, `ink on ${brand}`);
    assert.ok(contrast(rgb(p.muted), rgb(p.bg)) >= 4.5, `muted on ${brand}`);
    assert.ok(contrast(rgb(p.line), rgb(p.bg)) >= 3, `line on ${brand}`);
  }
});
// theme-lint:on

test("a brand that is not a hex colour falls back to the default instead of reaching the CSS", () => {
  assert.deepEqual(gatePalette("red;}</style><script>"), gatePalette(undefined));
  assert.doesNotMatch(passwordGate({ ...o, brand: "red;}</style><script>" }), /<script>/);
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
