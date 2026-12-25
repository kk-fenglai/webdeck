import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { deckCharts, decks, deckValues, glossary, members, orgs, users } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";

const TEXT = {
  zh: "---\ntitle: 保温杯报价\n---\n\n# 保温杯报价\n\n单价 {{v:bottle_price}}，见 [保温杯资料](http://localhost:3482/bottle/保温杯)\n\n网站 www.bottle.example/保温杯，写信 bottle@bottle.example\n\n型号 `bottle-保温杯` 和 Bottleneck\n\n---\n\n## 保温杯销量\n\n{{chart:bottle}}\n",
  en: "---\ntitle: bottle offer\n---\n\n# The bottle offer\n\nUnit price {{v:bottle_price}}, see [bottle documents](http://localhost:3482/bottle/保温杯)\n\nSite www.bottle.example/bottle, mail bottle@bottle.example\n\nModel `bottle-保温杯` and bottleneck\n\n---\n\n## bottle sales\n\n{{chart:bottle}}\n",
};
await db.insert(users).values({ id: "a", email: "test@example.com", name: "Test" });
const [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
await db.insert(glossary).values(["保温杯", "bottle"].map((term) => ({ orgId: "org", term, translations: { de: "Thermoskanne" } })));
for (const browser of ["chromium", "firefox", "webkit"]) for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"]) {
  const id = `${browser}-${l}-${view}`, value = (key: string, n: number, unit?: string) => ({ deckId: id, key, data: { key, label: key, value: n, unit, source: null, edited: null } });
  await db.insert(decks).values({ id, orgId: "org", ownerId: "a", kind: "slides", title: l === "zh" ? "保温杯报价" : "bottle offer", lang: l === "zh" ? "zh-CN" : "en", theme: "vault", markdown: TEXT[l] });
  await db.insert(deckValues).values([value("bottle_price", 1.2, "USD"), value("bottle_q1", 500), value("bottle_q2", 800)]);
  await db.insert(deckCharts).values({ deckId: id, key: "bottle", data: { key: "bottle", type: "bar", categories: ["Q1", "Q2"], series: [{ name: "2026", valueKeys: ["bottle_q1", "bottle_q2"] }] } });
  await publishDeck((await db.select().from(decks).where(eq(decks.id, id)))[0], org, "a");
}
console.log("seeded"); process.exit(0);
