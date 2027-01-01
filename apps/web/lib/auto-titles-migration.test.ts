// Migration 0024 and the code that uses it may go live in either order, on a database that already has projects.
import { mkdtempSync, readFileSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { db, withTransaction } from "./db";
import { decks, deckVersions, members, orgs, users } from "./db/schema";
import { markOf } from "./slides/draft";

const DRIZZLE = fileURLToPath(new URL("../drizzle", import.meta.url));
const slides = () => import("../app/(admin)/slides/actions");
const pages = () => import("../app/(admin)/pages/actions");
const me = <T>(run: () => Promise<T>) => actAs("a", run).then((r) => r.value as T);
const read = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
let org: typeof orgs.$inferSelect;

before(async () => {
  const old = mkdtempSync(join(tmpdir(), "before-0024-"));
  cpSync(DRIZZLE, old, { recursive: true });
  const journal = join(old, "meta/_journal.json");
  const all = JSON.parse(readFileSync(journal, "utf8")) as { entries: { idx: number }[] };
  writeFileSync(journal, JSON.stringify({ ...all, entries: all.entries.filter((e) => e.idx < 24) }));
  await migrate(db as never, { migrationsFolder: old });
  await db.execute(sql`alter table "users" add column if not exists "suspended_at" timestamp, add column if not exists "suspended_reason" text, add column if not exists "suspended_by" text`);
  await db.insert(users).values({ id: "a", email: "a@example.com" });
  [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
  await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
  await db.insert(decks).values([
    { id: "old-slides", orgId: "org", ownerId: "a", kind: "slides", title: "报价", lang: "zh-CN", markdown: "# 报价" },
    { id: "old-page", orgId: "org", ownerId: "a", kind: "page", title: "报价", lang: "zh-CN" },
  ]);
});

/** Everything that reads or writes a name, on projects of `kind`. */
async function throughAll(id: string, cover: string) {
  const { createPageVersion } = await import("./publish");
  const { saveTurn, restoreVersion } = await import("./slides/store");
  const deck = await read(id);
  if (deck.kind === "page") {
    await createPageVersion(deck, `<!DOCTYPE html><html><head><title>${cover}</title></head><body>${cover}</body></html>`, "a", "note", deck.currentVersionId);
    return (await read(id)).title;
  }
  await saveTurn({ deck, org, userId: "a", instruction: "写", slideIndex: null, slides: [`# ${cover}`], values: [], charts: [], reply: "好", lang: null, noticeLang: "zh", rejected: [], userText: "" });
  const typed = await me(async () => (await slides()).saveReportText(id, `# ${cover}\n\n手写`, markOf((await read(id)).markdown)));
  assert.ok(typed.ok);
  const [last] = await db.select().from(deckVersions).where(eq(deckVersions.deckId, id)).orderBy(sql`version desc`).limit(1);
  assert.ok(await restoreVersion(id, org, "a", last.version, markOf((await read(id)).markdown)));
  return (await read(id)).title;
}
const start = async (kind: "slides" | "page", title: string) => {
  const r = await me(async () => (kind === "page" ? (await pages()).startPage("org", { title, auto: true }) : (await slides()).startReport("org", { title, auto: true })));
  assert.ok("id" in r, JSON.stringify(r));
  return r.id;
};
const rename = async (id: string, now: string) => {
  const { kind, title } = await read(id);
  const edits = { title: { was: title, now } };
  const r = await me(async () => (kind === "page" ? (await pages()).updatePageInfo(id, edits) : (await slides()).updateReportInfo(id, edits)));
  assert.ok(r.ok, JSON.stringify(r));
};

test("the code first, then the migration: everything works, and no name changes on its own until the table is there", async () => {
  const made: string[] = [];
  for (const kind of ["slides", "page"] as const) {
    assert.equal(await throughAll(`old-${kind}`, "新封面"), "报价");
    const id = await start(kind, "给客户做一份报价");
    made.push(id);
    assert.equal(await throughAll(id, "保温杯报价"), "给客户做一份报价");
    await rename(id, "我起的名字");
    assert.equal((await read(id)).title, "我起的名字");
  }

  const before = await db.select().from(decks).orderBy(decks.id);
  await migrated();
  assert.deepEqual(await db.select().from(decks).orderBy(decks.id), before, "the migration changes no project");

  for (const id of ["old-slides", "old-page", ...made]) assert.equal(await throughAll(id, "又一个封面"), before.find((d) => d.id === id)!.title);
  for (const kind of ["slides", "page"] as const) assert.equal(await throughAll(await start(kind, "给客户做一份报价"), "保温杯报价"), "保温杯报价");
});

test("the migration first, then the code: a name the earlier release writes counts as a person's", async () => {
  const id = await start("page", "给客户做一份报价");
  assert.equal(await throughAll(id, "保温杯报价"), "保温杯报价");
  // the earlier release writes the title and knows nothing of the table
  await db.update(decks).set({ title: "我起的名字" }).where(eq(decks.id, id));
  assert.equal(await throughAll(id, "保温杯新报价"), "我起的名字");
  await withTransaction((tx) => tx.delete(decks).where(eq(decks.id, id)));
  assert.equal(await read(id), undefined, "a project is deleted as before");
});
