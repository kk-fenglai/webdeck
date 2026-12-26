// A finished page saved on the website: the site's own action, on a real database.
import { actAs } from "../test-session";
import { migrated } from "../db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { decks, deckVersions, generations, members, orgs, users } from "../db/schema";
import { MAX_PAGE_CHARS } from "./finished";

let actions: typeof import("../../app/(admin)/pages/actions");
before(async () => {
  await migrated();
  actions = await import("../../app/(admin)/pages/actions");
  await db.insert(users).values(["lin", "wei"].map((id) => ({ id, email: `${id}@example.com` })));
  await db.insert(orgs).values({ id: "a", name: "Kaiyue", slug: "a" });
  await db.insert(members).values({ orgId: "a", userId: "lin", role: "admin" });
});
const brings = async (html: string, fileName?: string) => (await actAs("lin", () => actions.importPage("a", { html, fileName }))).value!;

const HTML = `<!DOCTYPE html>\r\n<html lang="de">\n<head><title>Herbstmesse  2026</title><style>h1 { color: #b00 }</style></head>\n<body onload="go()"><h1>Willkommen &amp; hallo</h1>\t<script src="https://example.com/a.js"></script><script>if (1 < 2) go = () => {}</script></body>\n</html>`;

test("a finished page is kept character for character, and no AI is asked", async () => {
  const made = await brings(HTML);
  assert.ok("id" in made);
  const [deck] = await db.select().from(decks).where(eq(decks.id, made.id));
  const [version, ...more] = await db.select().from(deckVersions).where(eq(deckVersions.deckId, made.id));
  assert.equal(version.html, HTML);
  assert.equal(more.length, 0);
  assert.deepEqual([deck.kind, deck.title, deck.lang, deck.ownerId, deck.status, deck.currentVersionId], ["page", "Herbstmesse 2026", "de", "lin", "draft", version.id]);
  assert.equal((await db.select().from(generations)).length, 0);
});

test("a page without a title is named after its file, else its first words", async () => {
  const bare = "<html><body><h1>Spring fair</h1></body></html>";
  const title = async (fileName?: string) => { const made = await brings(bare, fileName); assert.ok("id" in made); return (await db.select().from(decks).where(eq(decks.id, made.id)))[0].title; };
  assert.equal(await title("offer for Berlin.HTML"), "offer for Berlin");
  assert.equal(await title(), "Spring fair");
});

test("what is not a whole page, or is too large, is refused with a reason and nothing is made", async () => {
  const before = (await db.select().from(decks)).length;
  for (const [html, code] of [["", "html.document"], ["Hello", "html.document"], ["<h1>Hello</h1>", "html.document"], ["<!DOCTYPE html><html><body>cut o", "html.document"], [`<html>${"x".repeat(MAX_PAGE_CHARS)}</html>`, "html.long"]]) {
    const made = await brings(html);
    assert.equal("error" in made && made.error.code, code);
  }
  assert.equal((await db.select().from(decks)).length, before);
});

test("someone outside the space cannot put a page into it", async () => {
  await actAs("wei", () => actions.importPage("a", { html: HTML })).catch(() => null);
  assert.equal((await db.select().from(decks).where(eq(decks.ownerId, "wei"))).length, 0);
});
