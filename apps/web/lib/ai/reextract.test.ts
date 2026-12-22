import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { knowledgeFiles, orgs, productCards } from "../db/schema";
import { extractCardsForFile } from "./extract";

before(migrated);

test("extracting a file again drops its cards' approval and hand edits, as the knowledge base warns, and no other card's", async () => {
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [file] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: "prices.csv", kind: "csv", pages: [{ page: 1, text: "A1=Model | B1=Price\nA2=K-200 | B2=1180" }], pageCount: 1 }).returning();
  await db.insert(productCards).values({ orgId: org.id, model: "BY-HAND", name: "BY-HAND", approved: true });
  const cards = async () => (await db.select().from(productCards).orderBy(productCards.model)).map((c) => [c.model, c.priceRange?.value, c.approved]);

  await extractCardsForFile(file.id);
  await db.update(productCards).set({ approved: true, priceRange: { value: "999" } }).where(eq(productCards.fileId, file.id));
  assert.deepEqual(await cards(), [["BY-HAND", undefined, true], ["K-200", "999", true]]);

  await extractCardsForFile(file.id);
  assert.deepEqual(await cards(), [["BY-HAND", undefined, true], ["K-200", "1180", false]]);
});
