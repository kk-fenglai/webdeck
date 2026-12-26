// Temporary: the walk's deck in the database, for site.mts.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { deckCharts, decks, deckValues, members, orgs, users } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";
import { data, DECK } from "./decks.mts";
await db.insert(users).values({ id: "a", email: "test@example.com", name: "Test" });
const [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
await db.insert(decks).values({ id: "long", orgId: "org", ownerId: "a", kind: "slides", title: "Long", lang: "en", theme: "light", markdown: DECK });
await db.insert(deckValues).values(Object.values(data.values).map((v) => ({ deckId: "long", key: v.key, data: v })));
await db.insert(deckCharts).values({ deckId: "long", key: "bar", data: data.charts.bar });
await publishDeck((await db.select().from(decks).where(eq(decks.id, "long")))[0], org, "a");
console.log("seeded"); process.exit(0);
