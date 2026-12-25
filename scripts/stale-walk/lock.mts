// Pushing the languages and publishing at the same moment, on a real Postgres with a connection each.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { decks, deckTranslations, deckValues, members, orgs, publicationLangs, publications, users } from "../../apps/web/lib/db/schema";
import { pushLanguages } from "../../apps/web/lib/publish";
import { publishReportAs } from "../../apps/web/lib/slides/publishing";
import { SOURCE_KEPT } from "../../apps/web/lib/slides/translations";

const [user] = await db.insert(users).values({ email: `${crypto.randomUUID()}@example.com` }).returning();
const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: crypto.randomUUID() }).returning();
await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
const markdown = "# 报价\n\n单价 {{v:price}}\n";
const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: user.id, kind: "slides", title: "报价", lang: "zh-CN", markdown }).returning();
await db.insert(deckTranslations).values({ deckId: deck.id, lang: "de", markdown: "# Angebot\n\nPreis {{v:price}}\n", sourceMarkdown: markdown, sourceVersionId: SOURCE_KEPT });
const price = (value: number) => ({ key: "price", label: "单价", value, unit: "USD", source: null, edited: null });
await db.insert(deckValues).values({ deckId: deck.id, key: "price", data: price(100) });
await publishReportAs(user.id, org, deck);
const [pub] = await db.select().from(publications).where(eq(publications.deckId, deck.id));

let wrong = 0, failed = 0;
const ROUNDS = 300;
for (let n = 1; n <= ROUNDS; n++) {
  await db.update(deckValues).set({ data: price(100 + n) }).where(eq(deckValues.deckId, deck.id));
  const both = await Promise.allSettled([
    new Promise((r) => setTimeout(r, (n % 20) / 2)).then(() => pushLanguages(deck.id, org)),
    publishReportAs(user.id, org, deck),
  ]);
  failed += both.filter((r) => r.status === "rejected").length;
  const rows = await db.select().from(publicationLangs).where(eq(publicationLangs.publicationId, pub.id));
  if (rows.length !== 1 || !rows[0].html.includes(String(100 + n))) wrong++;
  await publishReportAs(user.id, org, deck);
}
console.log(`${ROUNDS} rounds, ${wrong} with another price than the live version, ${failed} refused`);
process.exit(wrong || failed ? 1 : 0);
