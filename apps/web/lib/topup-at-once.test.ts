// Notices about payments that come at the same moment, on several connections of a real Postgres.
import { atOnce, migrated, skip } from "./db/real-postgres";
import { actAs } from "./test-session";
import { body, completed, disputed, held, notice, paid, refunded, setUp, takeDown } from "./test-stripe";
import test, { afterEach, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

let POST: typeof import("../app/api/stripe/webhook/route").POST;
let db: typeof import("./db").db, schema: typeof import("./db/schema"), balanceOf: typeof import("./ledger").balanceOf;
let who = "", n = 0;
before(async () => {
  if (skip) return;
  await migrated();
  [{ POST }, { db }, schema, { balanceOf }] = await Promise.all([import("../app/api/stripe/webhook/route"), import("./db"), import("./db/schema"), import("./ledger")]);
});
beforeEach(async () => {
  if (skip) return;
  setUp(); mock.method(console, "error", () => {});
  await db.insert(schema.users).values({ id: who = `u${++n}`, email: `u${n}@example.com` });
  await db.insert(schema.balances).values({ userId: who });
});
afterEach(takeDown);
const send = async (payload: string) => (await actAs("", () => POST(notice(payload)), { session: "" })).value!.status;
/** Each comes to wait for the balance before any of them goes on. */
const together = async (...payloads: string[]) => assert.deepEqual(
  (await atOnce("select 1 from balances where user_id = $1 for update", [who], payloads.map((p) => () => send(p)))).map((r) => (r.status === "fulfilled" ? r.value : r.reason)), payloads.map(() => 200));
const left = async () => (await balanceOf(who)) / 1_000_000;

test("two notices of one payment add it once and mail once", { skip }, async () => {
  const id = paid(who, 20);
  await together(completed(id), completed(id));
  assert.deepEqual([await left(), held.mails.length], [20, 1]);
});
test("two payments are both added", { skip }, async () => {
  await together(completed(paid(who, 20)), completed(paid(who, 10)));
  assert.equal(await left(), 30);
});
test("a refund and a dispute of one payment take no more than it added", { skip }, async () => {
  const id = paid(who, 10);
  await send(completed(id));
  await together(body("refund.created", refunded(id, 5)), body("charge.dispute.funds_withdrawn", disputed(id, 10)));
  assert.equal(await left(), 0);
});
test("what Stripe says is asked for only once the balance is locked, so an older answer cannot win", { skip }, async () => {
  const id = paid(who, 10), r = refunded(id, 10);
  await send(completed(id));
  let first = true;
  // the refund fails while the first of the two notices is being worked on, right after Stripe answered it
  held.before = (path) => {
    if (!path.endsWith("/refunds") || !first) return;
    first = false;
    const then = Response.json({ object: "list", has_more: false, data: [{ ...r }] });
    r.status = "failed";
    return new Promise((done) => setTimeout(() => done(then), 300));
  };
  await together(body("refund.created", r), body("refund.failed", r));
  assert.equal(await left(), 10);
});
