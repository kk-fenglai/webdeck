// Route-level authorization and token validation for GET & DELETE /api/pages/[id]/lock:
// 401 unauthenticated, 404 missing, 403 no edit permission, 400 missing/invalid token,
// 403 turn.stopOther (without aborting the holder's turn), and late-token mismatch safety.
import { project, who } from "../test-turns";
import { actAs } from "../test-session";
import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "../db";
import { deckMessages, members, users } from "../db/schema";
import { lockHeld, releaseLock, takeLock } from "./lock";
import { watchTurnStop } from "./turn-stop";
import { DELETE, GET } from "../../app/api/pages/[id]/lock/route";

const req = (id: string, method: "GET" | "DELETE", body?: unknown, query = "") =>
  new NextRequest(`http://localhost:3000/api/pages/${id}/lock${query}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function makeColleague(role: "admin" | "rep") {
  const { org } = who();
  const [u] = await db.insert(users).values({ email: `lock-${role}-${Date.now()}-${Math.random()}@example.com`, name: role === "admin" ? "Admin2" : "Rep" }).returning();
  await db.insert(members).values({ orgId: org.id, userId: u.id, role });
  return u;
}

test("DELETE /api/pages/[id]/lock returns 401 when unauthenticated", async () => {
  const id = await project("page");
  const { value: res } = await actAs("", () => DELETE(req(id, "DELETE", { token: new Date().toISOString() }), ctx(id)), { session: "" });
  assert.equal(res!.status, 401);
});

test("DELETE /api/pages/[id]/lock returns 404 for unknown project", async () => {
  await project("page");
  const missing = "00000000-0000-0000-0000-000000000000";
  const { value: res } = await actAs(who().user.id, () => DELETE(req(missing, "DELETE", { token: new Date().toISOString() }), ctx(missing)));
  assert.equal(res!.status, 404);
});

test("DELETE /api/pages/[id]/lock returns 403 when caller lacks edit permission", async () => {
  const id = await project("page");
  const rep = await makeColleague("rep");
  const { value: res } = await actAs(rep.id, () => DELETE(req(id, "DELETE", { token: new Date().toISOString() }), ctx(id)));
  assert.equal(res!.status, 403);
});

test("DELETE /api/pages/[id]/lock returns 400 when token is missing or invalid", async () => {
  const id = await project("page");
  const { value: r1 } = await actAs(who().user.id, () => DELETE(req(id, "DELETE", {}), ctx(id)));
  assert.equal(r1!.status, 400);
  const { value: r2 } = await actAs(who().user.id, () => DELETE(req(id, "DELETE", { token: "not-a-date" }), ctx(id)));
  assert.equal(r2!.status, 400);
});

test("DELETE /api/pages/[id]/lock returns 403 turn.stopOther when another editor tries to stop my turn, and leaves my turn running", async () => {
  const id = await project("page");
  const me = who().user.id;
  const admin2 = await makeColleague("admin");
  const token = await takeLock(id, me, { renew: false });
  assert.ok(token);
  const watch = watchTurnStop({ deckId: id, userId: me, token, pollMs: 60_000 });
  try {
    // GET /lock as admin2 sees held WITHOUT token
    const { value: getOther } = await actAs(admin2.id, () => GET(req(id, "GET"), ctx(id)));
    assert.equal(getOther!.status, 200);
    const otherView = await getOther!.json();
    assert.equal(otherView.state, "held");
    assert.equal(otherView.token, undefined);

    // GET /lock as me sees mine WITH token
    const { value: getMine } = await actAs(me, () => GET(req(id, "GET"), ctx(id)));
    assert.equal(getMine!.status, 200);
    const myView = await getMine!.json();
    assert.equal(myView.state, "mine");
    assert.equal(myView.token, token.toISOString());

    // DELETE /lock as admin2 is refused with 403 turn.stopOther
    const { value: delRes } = await actAs(admin2.id, () => DELETE(req(id, "DELETE", { token: token.toISOString() }), ctx(id)));
    assert.equal(delRes!.status, 403);
    const body = await delRes!.json();
    assert.equal(body.error?.code, "turn.stopOther");
    assert.equal(watch.signal.aborted, false);
    assert.equal(await lockHeld(id, me, token), true);
  } finally {
    watch.dispose();
    await releaseLock(id, me, token);
  }
});

test("DELETE /api/pages/[id]/lock with a stale token returns stopped:false and does not touch a newer turn", async () => {
  const id = await project("page");
  const me = who().user.id;
  const token1 = await takeLock(id, me, { renew: false });
  assert.ok(token1);
  await releaseLock(id, me, token1);

  const token2 = await takeLock(id, me, { renew: false });
  assert.ok(token2);
  await db.insert(deckMessages).values({ deckId: id, userId: me, role: "user", content: "Second turn", attachments: [] });
  const watch2 = watchTurnStop({ deckId: id, userId: me, token: token2, pollMs: 60_000 });
  try {
    const { value: res } = await actAs(me, () => DELETE(req(id, "DELETE", { token: token1.toISOString() }), ctx(id)));
    assert.equal(res!.status, 200);
    const body = await res!.json();
    assert.equal(body.stopped, false);
    assert.equal(watch2.signal.aborted, false);
    assert.equal(await lockHeld(id, me, token2), true);
    const msgs = await db.select().from(deckMessages).where(eq(deckMessages.deckId, id));
    assert.equal(msgs.length, 1);
  } finally {
    watch2.dispose();
    await releaseLock(id, me, token2);
  }
});

test("GET & DELETE /api/pages/[id]/lock report messageId while mine and turnStatus when queried with messageId", async () => {
  const id = await project("slides");
  const me = who().user.id;
  const { saveReply } = await import("../slides/store");

  const token = await takeLock(id, me, { renew: false });
  assert.ok(token);
  const [m1] = await db.insert(deckMessages).values({ deckId: id, userId: me, role: "user", content: "只问不改", attachments: [] }).returning();

  // While running, GET /lock exposes messageId to the lock holder
  const { value: runningRes } = await actAs(me, () => GET(req(id, "GET"), ctx(id)));
  assert.equal(runningRes!.status, 200);
  const runningView = await runningRes!.json();
  assert.equal(runningView.state, "mine");
  assert.equal(runningView.messageId, m1.id);

  // After saveReply, DELETE /lock and GET /lock?messageId= both directly report turnStatus: "saved"
  await saveReply({ deckId: id, slideIndex: null, reply: "这是回答。", userId: me, lockToken: token });
  const { value: delAfterReply } = await actAs(me, () => DELETE(req(id, "DELETE", { token: token.toISOString(), messageId: m1.id }), ctx(id)));
  assert.equal(delAfterReply!.status, 200);
  const delBody = await delAfterReply!.json();
  assert.equal(delBody.stopped, false);
  assert.equal(delBody.turnStatus, "saved");

  const { value: getAfterReply } = await actAs(me, () => GET(req(id, "GET", undefined, `?messageId=${encodeURIComponent(m1.id)}`), ctx(id)));
  assert.equal(getAfterReply!.status, 200);
  const getBody = await getAfterReply!.json();
  assert.equal(getBody.state, "free");
  assert.equal(getBody.turnStatus, "saved");
});
