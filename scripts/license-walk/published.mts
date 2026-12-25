import { randomUUID } from "node:crypto";
import { themeIndex } from "../../packages/deck/src/themes";
import { db } from "../../apps/web/lib/db";
import { decks, orgs, users } from "../../apps/web/lib/db/schema";
import { publishDeck } from "../../apps/web/lib/publish";

const LINE = "© 2026 Zara Zhang, MIT License, https://github.com/zarazhangrui/beautiful-html-templates";
const there = process.env.SIDE === "after";
const adapted = themeIndex.filter((t) => t.source);
let passed = 0;
const [owner] = await db.insert(users).values({ email: "walk@example.com", name: "Lin" }).returning();
const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: randomUUID() }).returning();
for (const { slug } of themeIndex) {
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: owner.id, kind: "slides", title: slug, lang: "en", theme: slug, markdown: `# ${slug}\n\nWe ship to Germany in 45 days.` }).returning();
  const pub = await publishDeck(deck, org, owner.id);
  const res = await fetch(`http://localhost:3000/p/${pub.slug}`);
  const html = await res.text();
  const found = html.split(LINE).length - 1, want = there && adapted.some((t) => t.slug === slug) ? 1 : 0;
  const ok = res.status === 200 && html.includes(`data-theme=&quot;${slug}&quot;`) && found === want;
  if (ok) passed++;
  console.log(ok ? "ok" : "FAIL", slug, res.status, `the line is there ${found} times, expected ${want}`);
}
console.log(`published pages: expected ${themeIndex.length}, passed ${passed}`);
process.exit(passed === themeIndex.length && adapted.length === 8 ? 0 : 1);
