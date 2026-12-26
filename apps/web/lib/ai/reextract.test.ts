import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { knowledgeFiles, orgs, productCards } from "../db/schema";
import { translate } from "../i18n/core";
import { reextractWarnings } from "../knowledge/reextract-warning";
import { extractCardsForFile, takeFile } from "./extract";

before(migrated);

test("extracting a file again drops its cards' approval and hand edits, as the knowledge base warns, and no other card's", async () => {
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "kaiyue" }).returning();
  const [file] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: "prices.csv", kind: "csv", pages: [{ page: 1, text: "A1=Model | B1=Price\nA2=K-200 | B2=1180" }], pageCount: 1 }).returning();
  await db.insert(productCards).values({ orgId: org.id, model: "BY-HAND", name: "BY-HAND", approved: true });
  const cards = async () => (await db.select().from(productCards).orderBy(productCards.model)).map((c) => [c.model, c.priceRange?.value, c.approved]);

  await extractCardsForFile((await takeFile(org.id, file.id, "first"))!);
  await db.update(productCards).set({ approved: true, priceRange: { value: "999" } }).where(eq(productCards.fileId, file.id));
  assert.deepEqual(await cards(), [["BY-HAND", undefined, true], ["K-200", "999", true]]);

  await extractCardsForFile((await takeFile(org.id, file.id, "again"))!);
  assert.deepEqual(await cards(), [["BY-HAND", undefined, true], ["K-200", "1180", false]]);
});

test("extracting again asks first when a card was edited or approved, and not right after extraction", async () => {
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
  const rows = Array.from({ length: 200 }, (_, i) => `A${i + 2}=K-${i} | B${i + 2}=${i}`).join("\n");
  const [file] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: "prices.csv", kind: "csv", pages: [{ page: 1, text: `A1=Model | B1=Price\n${rows}` }], pageCount: 1 }).returning();
  const ofFile = eq(productCards.fileId, file.id);
  const warning = async () => reextractWarnings(await db.select().from(productCards).where(ofFile)).get(file.id);

  await extractCardsForFile((await takeFile(org.id, file.id, "first"))!);
  const cards = await db.select().from(productCards).where(ofFile);
  assert.equal(cards.length, 200);
  assert.equal(await warning(), undefined);

  await db.update(productCards).set({ priceRange: { value: "999" }, updatedAt: new Date() }).where(eq(productCards.id, cards[7].id));
  const edited = (await warning())!;
  assert.match(edited, /手工改过的内容会丢失/);
  assert.doesNotMatch(edited, /审核/);

  await db.update(productCards).set({ approved: true }).where(eq(productCards.id, cards[8].id));
  const approved = (await warning())!;
  assert.match(approved, /要重新审核/);
  for (const w of [edited, approved]) assert.doesNotMatch(translate("en", w), /[一-鿿]/);

  await extractCardsForFile((await takeFile(org.id, file.id, "again"))!);
  assert.equal(await warning(), undefined);
});
