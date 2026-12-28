import { db } from "../../apps/web/lib/db";
import { deckMessages, decks, deckVersions, members, orgs, users } from "../../apps/web/lib/db/schema";
import { eq } from "drizzle-orm";
import { topUp } from "../../apps/web/lib/ledger";
const HTML = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>橱柜</title></head><body><h1>橱柜报价</h1></body></html>';
const at = new Date("2026-12-20T08:00:00Z");
for (const l of ["zh", "en"]) for (const view of ["desktop", "phone"]) for (const [state, left] of [["rich", 7_580_000], ["low", 780_000], ["short", 50_000]] as const) {
  const id = `${state}-${l}-${view}`;
  await db.insert(users).values({ id, email: `${id}@example.com`, name: "Test" });
  await db.insert(orgs).values({ id, name: "Kaiyue", slug: id });
  await db.insert(members).values({ orgId: id, userId: id, role: "admin" });
  await topUp({ userId: id, micros: left, paymentId: `walk:${id}`, reason: "walk" });
  for (const kind of ["slides", "page"] as const) for (const written of [false, true]) {
    const deck = `${kind}-${written ? "full" : "empty"}-${id}`, markdown = "# 橱柜报价\n\n---\n\n## 交期\n\n- 30 天";
    await db.insert(decks).values({ id: deck, orgId: id, ownerId: id, kind, title: "橱柜报价", lang: "zh-CN", theme: "vault", markdown: written && kind === "slides" ? `${markdown}\n- 含安装` : "", createdAt: at, updatedAt: at });
    if (written) {
      const rows = await db.insert(deckVersions).values([1, 2].map((version) => ({ deckId: deck, version, markdown: kind === "slides" ? markdown : "", html: HTML, note: version === 1 ? "第一稿" : "改短", createdBy: id, createdAt: at }))).returning();
      await db.update(decks).set({ currentVersionId: rows[1].id }).where(eq(decks.id, deck));
    }
    await db.insert(deckMessages).values({ deckId: deck, role: "user", content: "写一份报价", attachments: [], createdAt: at });
  }
}
console.log("seeded"); process.exit(0);
