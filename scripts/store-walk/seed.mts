import { db } from "../../apps/web/lib/db";
import { decks, deckSources, knowledgeFiles, members, orgs, pageImages, users } from "../../apps/web/lib/db/schema";
for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"]) {
  const c = `${l}-${view}`, zh = l === "zh", lang = zh ? "zh-CN" : "en", markdown = zh ? "# 保温杯报价\n\n500 ml，每件 US$1.20 起\n" : "# Vacuum bottle offer\n\n500 ml, from US$1.20 each\n";
  await db.insert(users).values({ id: c, email: `${c}@example.com`, name: "Test" });
  await db.insert(orgs).values({ id: c, name: "Kaiyue", slug: c });
  await db.insert(members).values({ orgId: c, userId: c, role: "admin" });
  for (const [id, title] of [["add", zh ? "加文件的工程" : "Project for files"], ["gone", zh ? "要删的工程" : "Project to delete"], ["many", zh ? "三百张图" : "Three hundred pictures"]])
    await db.insert(decks).values({ id: `${id}-${c}`, orgId: c, ownerId: c, kind: "slides", title, lang, theme: "vault", markdown });
  const file = (name: string, purpose: "report" | "knowledge") => ({ orgId: c, name, kind: "csv" as const, size: 24, purpose, storageKey: `${c}/seed-${crypto.randomUUID()}/${name}`, pages: [], pageCount: 0, status: "ready" as const, cardsExtracted: 1, uploadedBy: c });
  await db.insert(knowledgeFiles).values([file("stored.csv", "knowledge"), file("lost.csv", "knowledge")]);
  const five = await db.insert(knowledgeFiles).values([1, 2, 3, 4, 5].map((n) => file(`source-${n}.csv`, "report"))).returning();
  await db.insert(deckSources).values(five.map((f) => ({ deckId: `gone-${c}`, fileId: f.id })));
  await db.insert(pageImages).values(Array.from({ length: 300 }, (_, i) => ({ id: `${c}-${i}`, orgId: c, deckId: `many-${c}`, key: `${c}/page-images/${i}`, mime: "image/png", source: "upload" as const })));
}
console.log("seeded"); process.exit(0);
