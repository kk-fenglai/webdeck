import { actAs } from "./test-session";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NotFoundView } from "../components/not-found-view";
import { db } from "./db";
import { PATH_HEADER } from "./next-path";
import { decks, deckVersions, members, orgs, publications, users } from "./db/schema";
import { proxy } from "../proxy";

import layout from "../app/(studio)/layout";
import * as slides from "../app/(studio)/slides/[id]/page";
import * as pages from "../app/(studio)/pages/[id]/page";
import { GET } from "../app/p/[slug]/route";

const guest = (run: () => Promise<void>) => actAs("", run, { session: "" });

before(async () => {
  await migrated();
  // Simulate a future schema with several links, only in this test's in-memory database.
  await db.execute(sql`alter table publications drop constraint publications_deck_id_unique`);
});

for (const [path, kind, page] of [["slides", "slides", slides], ["pages", "page", pages]] as const) {
  test(`/${path}/id keeps the editor private and sends readers only to the unique live link`, async () => {
    const [org, other] = await db.insert(orgs).values(["here", "there"].map(name => ({ name, slug: crypto.randomUUID() }))).returning();
    const [owner, member, outsider] = await db.insert(users).values(["owner", "member", "outsider"].map(name => ({ email: `${path}-${name}@example.com` }))).returning();
    const orgId = org.id;
    await db.insert(members).values([{ orgId, userId: owner.id }, { orgId, userId: member.id }, { orgId: other.id, userId: outsider.id }]);
    const [deck] = await db.insert(decks).values({ orgId, ownerId: owner.id, kind, visibility: "private", title: "Private draft" }).returning();
    const props = { params: Promise.resolve({ id: deck.id }), searchParams: Promise.resolve({ s: "ignored" }) };
    const open = () => page.default(props);
    const missing = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };
    const seen = new Map<string, string>();
    /** Signed out, this address is a 404: what the page then says, but for the address itself. */
    const gone = async (why: string, at: string = path, id = deck.id) => {
      const shown = await actAs("", async () => {
        await assert.rejects((at === "slides" ? slides : pages).default({ ...props, params: Promise.resolve({ id }) }), missing, why);
        return renderToStaticMarkup(createElement("div", null, await NotFoundView()));
      }, { session: "", headers: { [PATH_HEADER]: `/${at}/${id}?tab=analytics` } });
      assert.ok(shown.value?.includes(encodeURIComponent(`/${at}/${id}?tab=analytics`)), why);
      seen.set(why, shown.value!.replaceAll(id, "ID").replaceAll(`%2F${at}%2F`, "%2FKIND%2F"));
    };

    const [version] = await db.insert(deckVersions).values({ deckId: deck.id, version: 1, markdown: "", html: "" }).returning();
    const slug = path + "-live";
    const link = { orgId, deckId: deck.id, versionId: version.id, version: 1, slug };
    await db.insert(publications).values({ ...link, requireEmail: true });
    const wrong = kind === "slides" ? pages : slides;
    for (const id of ["", member.id, outsider.id]) {
      const result = await actAs(id, async () => {
        assert.deepEqual(await page.generateMetadata(props), { title: "Allpage" });
        await assert.rejects(open(), { digest: `NEXT_REDIRECT;replace;/p/${slug};307;` });
        await assert.rejects(wrong.default(props), missing);
        await assert.rejects(page.default({ ...props, params: Promise.resolve({ id: "absent" }) }), missing);
        return true;
      }, id ? {} : { session: "" });
      assert.equal(result.value, true, result.to?.pathname);
    }
    const editor = await actAs(owner.id, async () => {
      assert.deepEqual(await page.generateMetadata(props), { title: deck.title });
      return open();
    });
    assert.ok(editor.value);
    await guest(async () => {
      const target = eq(publications.slug, slug);
      for (const gate of ["email", "password"]) {
        if (gate === "password") await db.update(publications).set({ passwordHash: "fixture" }).where(target);
        await assert.rejects(open(), { digest: `NEXT_REDIRECT;replace;/p/${slug};307;` });
        const response = await GET(new NextRequest(`https://example.com/p/${slug}`), { params: Promise.resolve({ slug }) });
        assert.equal(response.status, 401);
        assert.match(await response.text(), new RegExp(`type="${gate}"`));
      }
      await db.update(publications).set({ revokedAt: new Date() }).where(target);
      await gone("revoked");
      await db.update(publications).set({ revokedAt: null, expiresAt: new Date(0) }).where(target);
      await gone("expired");
      await db.insert(publications).values({ ...link, slug: path + "-second" });
      await assert.rejects(open(), { digest: `NEXT_REDIRECT;replace;/p/${path}-second;307;` });
      await db.update(publications).set({ expiresAt: null }).where(target);
      await gone("several links");
      await gone("wrong kind", kind === "slides" ? "pages" : "slides");
      await db.delete(publications).where(eq(publications.deckId, deck.id));
      await gone("draft");
      await gone("absent", path, "absent");
      assert.equal(new Set(seen.values()).size, 1, [...seen.keys()].join());
    });
  });

  test(`/${path}/id passes through the layout signed out and cannot be cached`, async () => {
    assert.equal((await actAs("", async () => layout({ children: "child" }), { session: "" })).value, "child");
    const response = proxy(new NextRequest(`https://example.com/${path}/id`));
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  });
}
