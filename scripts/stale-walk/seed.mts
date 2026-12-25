import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { decks, deckTranslations, deckValues, members, orgs, users } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";
import { FIRST, LIVE, priceIs } from "./texts.mts";

await db.insert(users).values({ id: "a", email: "test@example.com", name: "Test" });
const [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
for (const browser of ["chromium", "firefox", "webkit"]) for (const l of ["zh", "en"] as const) for (const view of ["desktop", "phone"]) {
  const id = `${browser}-${l}-${view}`;
  // the version from before has no column for the text, and leaves it out
  const from = (lang: string) => ({ deckId: id, lang, provider: "deepseek", markdown: FIRST[l].replace("# ", `# ${lang.toUpperCase()} `), sourceMarkdown: FIRST[l], sourceVersionId: "source_markdown" });
  await db.insert(decks).values({ id, orgId: "org", ownerId: "a", kind: "slides", title: l === "zh" ? "保温杯报价" : "Bottle offer", lang: l === "zh" ? "zh-CN" : "en", theme: "vault", markdown: FIRST[l] });
  await db.insert(deckValues).values({ deckId: id, key: "price", data: priceIs(2) });
  await db.insert(deckTranslations).values(LIVE.map(from));
  await publishDeck((await db.select().from(decks).where(eq(decks.id, id)))[0], org, "a");
  await db.insert(deckTranslations).values(from("ar"));
}
console.log("seeded"); process.exit(0);
