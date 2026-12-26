// Runs inside a checkout of an earlier version, on the database this version's migration has changed: that version sends
// alerts and shows their record. The services' answers are made up here; nothing leaves the machine.
import { actAs } from "./test-session";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";

process.env.RESEND_API_KEY = "fake";
const answers: [string, () => Response][] = [
  ["taken", () => Response.json({ errcode: 0 })],
  ["a code", () => Response.json({ errcode: 93000 })],
  ["a status", () => new Response("", { status: 502 })],
  ["a code of another form", () => Response.json({ errcode: "an-old-text" })],
];
const logged: string[] = [];
console.error = (...a: unknown[]) => { logged.push(a.join(" ")); };

async function main() {
  const { db } = await import("./db");
  const { decks, deckVersions, members, notifications, notifyChannels, orgs, publications, users, visitors, visits } = await import("./db/schema");
  const { notifyVisit } = await import("./notify");
  const { AnalyticsPanel } = await import("../app/(studio)/slides/[id]/analytics-panel");
  await db.insert(users).values({ id: "rep", email: "rep@example.com", name: "Rep" });
  await db.insert(orgs).values({ id: "old", name: "Old", slug: "old" });
  await db.insert(members).values({ orgId: "old", userId: "rep", role: "admin" });
  await db.insert(notifyChannels).values({ id: "old-w", orgId: "old", type: "wecom", config: { webhook: "https://qyapi.weixin.qq.com/not-a-robot" } });
  const [deck] = await db.insert(decks).values({ id: "old-deck", orgId: "old", ownerId: "rep", kind: "slides", title: "T", lang: "en", theme: "vault", markdown: "# One" }).returning();
  await db.insert(deckVersions).values({ id: "old-ver", deckId: deck.id, version: 1, markdown: "# One", html: "" });
  const [pub] = await db.insert(publications).values({ id: "old-pub", deckId: deck.id, orgId: "old", slug: "old", versionId: "old-ver", version: 1 }).returning();
  await db.insert(visitors).values({ id: "old-vr", publicationId: pub.id, vid: "device" });
  await db.insert(visits).values({ id: "old-v", publicationId: pub.id, visitorId: "old-vr" });
  // a record as the migration leaves it
  await db.insert(notifications).values({ id: "old-0", orgId: "old", publicationId: pub.id, visitorId: "old-vr", visitId: "old-v", kind: "click", channel: "wecom", target: "企业微信", status: "failed", error: "unknown", createdAt: new Date(0) });
  for (const [, answer] of answers) {
    globalThis.fetch = (async (url: unknown) => (String(url).includes("qyapi") ? answer() : Response.json({ id: "1" }))) as typeof fetch;
    await actAs("rep", () => notifyVisit({ publicationId: pub.id, visitId: "old-v", visitorId: "old-vr", kind: "first_open" }));
  }
  await actAs("rep", () => notifyVisit({ publicationId: pub.id, visitId: "old-v", visitorId: "old-vr", kind: "repeat_open" }));
  const { value } = await actAs("rep", async () => renderToStaticMarkup(await AnalyticsPanel({ deck, pub, slideTitles: ["One"] })), { cookies: { lang: "zh" } });
  const lines = [...value!.matchAll(/<li class="flex justify-between gap-3"><span[^>]*>(.*?)<\/span>/g)].map((m) => m[1]);
  console.log(`the earlier version's page: ${JSON.stringify(lines)}`);
  assert.equal(lines.length, 10); // four alerts to mail and robot, the merged one, and the one from before
  assert.ok(lines.includes("按钮点击 · wecom · 失败: unknown"));
  assert.deepEqual(logged, []);
}
main().then(() => process.exit(0), (e) => { process.stderr.write(`${e?.stack ?? e}\n`); process.exit(1); });
