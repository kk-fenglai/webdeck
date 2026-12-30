import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { decks, members, orgs, users } from "../db/schema";
import { createPage, updatePage } from "./pages";

before(migrated);

test("a free page nobody named that is changed through the connector is renamed by its <title> as in the studio, and a title given with it wins", async () => {
  const [user] = await db.insert(users).values({ email: "a@example.com" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" }).returning();
  const m = { org, user: { ...user, email: "a@example.com" }, member };
  const html = (title: string) => `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body><p>Hello</p></body></html>`;
  const page = await createPage(m, { kind: "page", title: "Spring fair", html: html("Spring fair") }, { auto: true });
  let revision = page.revision;
  const update = async (change: { html: string; title?: string }) => {
    ({ revision } = await updatePage(m, { id: page.id, revision, ...change }));
    return (await db.select({ title: decks.title }).from(decks).where(eq(decks.id, page.id)))[0].title;
  };
  assert.equal(await update({ html: html("Autumn fair") }), "Autumn fair");
  assert.equal(await update({ html: html("Winter fair"), title: "For the boss" }), "For the boss");
  assert.equal(await update({ html: html("Summer fair") }), "For the boss");

  const titled = await createPage(m, { kind: "page", title: "Spring fair", html: html("Spring fair") });
  await updatePage(m, { id: titled.id, revision: titled.revision, html: html("Autumn fair") });
  assert.equal((await db.select().from(decks).where(eq(decks.id, titled.id)))[0].title, "Spring fair", "a title given when it was made is kept too");
});
