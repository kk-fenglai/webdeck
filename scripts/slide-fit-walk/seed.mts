// Temporary: one long deck in the database, for site.mts.
import { eq } from "drizzle-orm";
import { db } from "../../apps/web/lib/db";
import { deckCharts, decks, deckValues, members, orgs, users } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";
import { PAPER } from "../verify-fit-paper.ts";
await db.insert(users).values({ id: "a", email: "test@example.com", name: "Test" });
const [org] = await db.insert(orgs).values({ id: "org", name: "Kaiyue", slug: "kaiyue" }).returning();
await db.insert(members).values({ orgId: "org", userId: "a", role: "admin" });
await db.insert(decks).values({ id: "long", orgId: "org", ownerId: "a", kind: "slides", title: "Long", lang: "en", theme: "signal", markdown: PAPER });
await db.insert(deckValues).values([1, 2, 3, 4].map((i) => ({ deckId: "long", key: `v${i}`, data: { key: `v${i}`, label: "x", value: i * 900, source: null, edited: null } })));
await db.insert(deckCharts).values({ deckId: "long", key: "bar", data: { key: "bar", type: "bar", title: "Orders", categories: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "2026", valueKeys: ["v1", "v2", "v3", "v4"] }] } });
await publishDeck((await db.select().from(decks).where(eq(decks.id, "long")))[0], org, "a");
console.log("seeded"); process.exit(0);
