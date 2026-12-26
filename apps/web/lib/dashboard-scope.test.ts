// The dashboard counts what its reader may open. One company with an admin and two reps, private, department and
// company-wide slides; the page itself runs against a real database.
import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { db } from "./db";
import { decks, deckVersions, departmentMembers, departments, members, orgs, publications, users, visitors, visits } from "./db/schema";

let dashboard: typeof import("../app/(admin)/dashboard/page").default;

const HOUR = 60 * 60_000, now = Date.now();
type Setup = { id: string; ownerId: string; visibility: "private" | "inherit" | "org"; departmentId?: string; opens: number; status?: "draft" };
const DECKS: Setup[] = [
  { id: "ann-private", ownerId: "ann", visibility: "private", opens: 1 },
  { id: "ben-private", ownerId: "ben", visibility: "private", opens: 25 }, // the latest 25 opens: more than the 20 shown
  { id: "ben-sales", ownerId: "ben", visibility: "inherit", departmentId: "sales", opens: 0 },
  { id: "ben-export", ownerId: "ben", visibility: "inherit", departmentId: "export", opens: 1 },
  { id: "boss-org", ownerId: "boss", visibility: "org", opens: 2 },
  { id: "ann-draft", ownerId: "ann", visibility: "private", opens: 0, status: "draft" },
  { id: "boss-draft", ownerId: "boss", visibility: "private", opens: 0, status: "draft" },
];

before(async () => {
  await migrated();
  ({ default: dashboard } = await import("../app/(admin)/dashboard/page"));
  await db.insert(users).values(["boss", "ann", "ben", "new", "out"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  await db.insert(orgs).values([{ id: "org", name: "Kaiyue", slug: "kaiyue" }, { id: "elsewhere", name: "Other", slug: "other" }]);
  await db.insert(members).values([{ orgId: "org", userId: "boss", role: "admin" }, ...["ann", "ben"].map((userId) => ({ orgId: "org", userId, role: "rep" as const })), { orgId: "elsewhere", userId: "new", role: "rep" }, { orgId: "elsewhere", userId: "out", role: "admin" }]);
  await db.insert(departments).values([{ id: "sales", orgId: "org", name: "Sales" }, { id: "export", orgId: "org", name: "Export" }]);
  await db.insert(departmentMembers).values([{ departmentId: "sales", userId: "ann" }, { departmentId: "sales", userId: "ben" }, { departmentId: "export", userId: "ben" }]);
  const all = [...DECKS.map((d) => ({ ...d, orgId: "org" })), { id: "out-private", ownerId: "out", visibility: "private" as const, opens: 1, orgId: "elsewhere" }];
  for (const [i, { opens, status, ...deck }] of all.entries()) {
    await db.insert(decks).values({ ...deck, kind: "slides", title: `title ${deck.id}`, customerName: `customer ${deck.id}`, status: status ?? "published" });
    if (status) continue;
    await db.insert(deckVersions).values({ id: `v-${deck.id}`, deckId: deck.id, version: 1, markdown: "", html: "" });
    await db.insert(publications).values({ id: `p-${deck.id}`, deckId: deck.id, orgId: deck.orgId, slug: deck.id, versionId: `v-${deck.id}`, version: 1, publishedAt: new Date(now - HOUR) });
    await db.insert(visitors).values({ id: `r-${deck.id}`, publicationId: `p-${deck.id}`, vid: "device" });
    const age = deck.id === "ben-private" ? 0 : 10 + i;
    for (let n = 0; n < opens; n++) await db.insert(visits).values({ id: `o-${deck.id}-${n}`, visitorId: `r-${deck.id}`, publicationId: `p-${deck.id}`, startedAt: new Date(now - (age * 60 + n) * 1000) });
  }
});

type Node = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
const nodes = (node: unknown): Node[] => (Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === "object" ? [node as Node, ...nodes((node as Node).props?.children)] : []);
const words = (node: unknown): string => (Array.isArray(node) ? node.map(words).join("") : node && typeof node === "object" ? words((node as Node).props?.children) : typeof node === "string" || typeof node === "number" ? String(node) : "");

/** What the dashboard shows this person: its four numbers, the rows by rep, the titles in the feed, and all its words. */
async function shown(userId: string) {
  const { value } = await actAs(userId, () => dashboard(), { cookies: { lang: "zh" } });
  const all = nodes(value);
  const stats = all.filter((n) => typeof n.props?.label === "string" && "value" in n.props);
  return {
    numbers: stats.map((n) => n.props!.value),
    total: stats[3].props!.sub,
    reps: all.filter((n) => n.type === "tr").slice(1).map((n) => [n.props!.children].flat().map(words)).sort((a, b) => a[0].localeCompare(b[0])),
    feed: all.filter((n) => String(n.props?.href).startsWith("/slides/")).map(words),
    text: words(value),
  };
}
const NOTE = "只统计你能打开的内容";

test("an admin's dashboard counts everything in the company, as it always has", async () => {
  const d = await shown("boss");
  assert.deepEqual(d.numbers, [5, 4, 1, 5]);
  assert.equal(d.total, "共 7 份幻灯片");
  assert.deepEqual(d.reps, [["ann", "1", "1", "0"], ["ben", "3", "2", "1"], ["boss", "1", "1", "0"]]);
  assert.deepEqual(d.feed, Array(20).fill("title ben-private"));
  assert.ok(!d.text.includes(NOTE));
});

test("a rep's dashboard counts what they may open: their own, their department's and the company's", async () => {
  const d = await shown("ann");
  assert.deepEqual(d.numbers, [3, 2, 1, 3]);
  assert.equal(d.total, "共 4 份幻灯片");
  assert.deepEqual(d.reps, [["ann", "1", "1", "0"], ["ben", "1", "0", "1"], ["boss", "1", "1", "0"]]);
  assert.deepEqual(d.feed, ["title ann-private", "title boss-org", "title boss-org"]);
  assert.doesNotMatch(d.text, /ben-private|ben-export/);
  assert.ok(d.text.includes(NOTE));
});

test("another rep sees theirs, with the latest 20 opens of what they may open", async () => {
  const d = await shown("ben");
  assert.deepEqual(d.numbers, [4, 3, 1, 4]);
  assert.equal(d.total, "共 4 份幻灯片");
  assert.deepEqual(d.reps, [["ben", "3", "2", "1"], ["boss", "1", "1", "0"]]);
  assert.deepEqual(d.feed, Array(20).fill("title ben-private"));
  assert.doesNotMatch(d.text, /ann-private/);
});

test("a new member with no project to open gets an empty dashboard", async () => {
  const d = await shown("new");
  assert.deepEqual(d.numbers, [0, 0, 0, 0]);
  assert.equal(d.total, "共 0 份幻灯片");
  assert.deepEqual(d.reps, []);
  assert.deepEqual(d.feed, []);
  assert.ok(d.text.includes(NOTE));
});
