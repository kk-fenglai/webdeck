import { db } from "../../apps/web/lib/db";
import { decks, deckTranslations, knowledgeFiles, members, orgs, productCards, users } from "../../apps/web/lib/db/schema";
import { TEXT } from "./text.mts";
for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"]) {
  const c = `${l}-${view}`, zh = l === "zh", name = zh ? "产品目录.txt" : "catalogue.txt";
  await db.insert(users).values({ id: c, email: `${c}@example.com`, name: "Test" });
  await db.insert(orgs).values({ id: c, name: "Kaiyue", slug: c });
  await db.insert(members).values({ orgId: c, userId: c, role: "admin" });
  await db.insert(decks).values({ id: `deck-${c}`, orgId: c, ownerId: c, kind: "slides", title: zh ? "保温杯报价" : "Vacuum bottle offer", lang: zh ? "zh-CN" : "en", theme: "vault", markdown: TEXT[l] });
  for (const lang of ["de", "es", "fr"]) await db.insert(deckTranslations).values({ deckId: `deck-${c}`, lang, provider: "deepseek", markdown: `# earlier ${lang} text\n`, updatedAt: new Date(Date.now() - 86_400_000) });
  const [file] = await db.insert(knowledgeFiles).values({ orgId: c, name: `${c} ${name}`, kind: "text", size: 2048, pages: [{ page: 1, text: "KB-500 vacuum bottle, 500 ml" }], pageCount: 1, status: "ready", cardsExtracted: 1, uploadedBy: c }).returning();
  const at = new Date();
  await db.insert(productCards).values({ orgId: c, fileId: file.id, model: "EARLIER-1", name: zh ? "原来的卡片" : "Earlier card", createdAt: at, updatedAt: at });
}
console.log("seeded"); process.exit(0);
