// Rows an earlier version wrote hold a database's own words or a Chinese sentence. What a page and Claude read from them.
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { db } from "./db";
import { decks, deckSources, generations, knowledgeFiles, members, orgs, users } from "./db/schema";
import { answer } from "./connector/protocol";
import { msg, sentence, type Message } from "./i18n/errors";

const RAW = 'Failed query: insert into "product_cards" ("id","price") values ($1,$2)\nparams: SECRET-PRICE';
const LEAK = /Failed query|insert into|SECRET/;
const HAN = /[㐀-鿿]/;

let who: { org: typeof orgs.$inferSelect; user: typeof users.$inferSelect & { email: string }; member: typeof members.$inferSelect; tokenId: string };
before(async () => {
  await migrated();
  const [user] = await db.insert(users).values({ email: "a@example.com" }).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [member] = await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" }).returning();
  who = { org, user: { ...user, email: "a@example.com" }, member, tokenId: "t" };
});

/** A page whose only source and only run failed with `error`, stored as text in both columns. */
async function failedPage(error: string) {
  const [file] = await db.insert(knowledgeFiles).values({ orgId: who.org.id, name: "a.xlsx", kind: "xlsx", status: "failed", uploadedBy: who.user.id }).returning();
  const [deck] = await db.insert(decks).values({ orgId: who.org.id, ownerId: who.user.id, kind: "page", title: "T", lang: "en" }).returning();
  await db.insert(deckSources).values({ deckId: deck.id, fileId: file.id });
  await db.insert(generations).values({ orgId: who.org.id, userId: who.user.id, deckId: deck.id, kind: "page", input: { instruction: "x", connector: true }, status: "failed" });
  await db.execute(sql`update knowledge_files set error = ${error} where id = ${file.id}`);
  await db.execute(sql`update generations set error = ${error} where deck_id = ${deck.id}`);
  const read = (await answer({ id: 1, method: "tools/call", params: { name: "read_page", arguments: { id: deck.id } } }, who, () => {})) as { result: { content: { text: string }[] } };
  return { fileId: file.id, deckId: deck.id, page: read.result.content[0].text };
}
const onKnowledgePage = async (id: string): Promise<Message | null> => (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, id)))[0].error;

test("a database's own words in either column reach neither the knowledge page nor read_page", async () => {
  const { fileId, deckId, page } = await failedPage(RAW);
  const error = await onKnowledgePage(fileId);
  assert.deepEqual(error, msg("unknown"));
  for (const lang of ["zh", "en"] as const) assert.doesNotMatch(sentence(lang, error!), LEAK);
  assert.deepEqual((await db.select().from(generations).where(eq(generations.deckId, deckId)))[0].error, msg("unknown"));
  assert.doesNotMatch(page, LEAK);
  assert.ok(page.includes(sentence("en", msg("unknown"))), page);
});

test("an old Chinese sentence keeps its reason, in the reader's language and in English for Claude", async () => {
  const { fileId, page } = await failedPage("读取失败：不支持 .xyz 格式的文件");
  const error = (await onKnowledgePage(fileId))!;
  assert.equal(sentence("en", error), "Read failed: .xyz files are not supported");
  assert.equal(sentence("zh", error), "读取失败：不支持 .xyz 格式的文件");
  assert.ok(page.includes("Read failed: .xyz files are not supported"), page);
  assert.doesNotMatch(page, HAN);
});

test("a new failure is stored as its code and parameters", async () => {
  const [file] = await db.insert(knowledgeFiles).values({ orgId: who.org.id, name: "b.xyz", kind: "text", status: "failed", error: msg("read.failed", { reason: msg("file.unsupported", { ext: "xyz" }) }) }).returning();
  const { rows } = await db.execute(sql`select error from knowledge_files where id = ${file.id}`) as unknown as { rows: { error: string }[] };
  assert.deepEqual(JSON.parse(rows[0].error), { code: "read.failed", params: { reason: { code: "file.unsupported", params: { ext: "xyz" } } } });
});
