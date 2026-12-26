// How many answers a page takes from one network, and in all. The site's own route runs against a real database.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { db } from "./db";
import { decks, deckVersions, orgs, pageResponses, publications, users } from "./db/schema";

process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
let answers: typeof import("../app/p/[slug]/answers/route");
before(async () => {
  await migrated();
  answers = await import("../app/p/[slug]/answers/route");
  await db.insert(users).values({ id: "a", email: "a@example.com" });
  await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" });
  await db.insert(decks).values({ id: "survey", orgId: "org", ownerId: "a", kind: "page", title: "Survey", status: "published" });
  await db.insert(deckVersions).values({ id: "v", deckId: "survey", version: 1, markdown: "", html: `<fieldset data-wd-question="budget"><legend>Budget?</legend><label><input type="radio" name="budget" value="low">Low</label></fieldset>` });
  await db.insert(publications).values({ deckId: "survey", orgId: "org", slug: "survey", versionId: "v", version: 1 });
});

const answer = async (ip: string) => {
  const request = new NextRequest("http://localhost:3000/p/survey/answers", { method: "POST", headers: { "x-forwarded-for": ip }, body: JSON.stringify({ name: "Ann", answers: { budget: ["low"] } }) });
  const { value } = await actAs("nobody", () => answers.POST(request, { params: Promise.resolve({ slug: "survey" }) }));
  return [value!.status, (await value!.json()).error ?? "ok"];
};

test("one network may send 100 answers in ten minutes, the 101st is refused, and others go on", async () => {
  await db.delete(pageResponses);
  for (let n = 1; n <= 100; n++) assert.deepEqual(await answer("203.0.113.7"), [200, "ok"], `answer ${n}`);
  assert.deepEqual(await answer("203.0.113.7"), [429, "rate"]);
  assert.deepEqual(await answer("203.0.113.8"), [200, "ok"]);
  await db.update(pageResponses).set({ createdAt: new Date(Date.now() - 11 * 60_000) });
  assert.deepEqual(await answer("203.0.113.7"), [200, "ok"]);
});

test("a page still takes 2000 answers in all", async () => {
  await db.delete(pageResponses);
  await db.insert(pageResponses).values(Array.from({ length: 1999 }, () => ({ deckId: "survey", version: 1, name: "Ann", answers: { budget: ["low"] }, ipHash: "elsewhere" })));
  assert.deepEqual(await answer("203.0.113.7"), [200, "ok"]);
  assert.deepEqual(await answer("203.0.113.7"), [429, "full"]);
});
