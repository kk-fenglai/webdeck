// Someone who wants to send a page to a customer opens "Share", and has the link there or a way to the window that makes
// it. The real studios, in the tab of ./test-studio; below, what the server gives them, on a real database.
import { actAs } from "./test-session";
import { ACCESS, openTab, type Kind, type Project, type Tab } from "./test-studio";
import { migrated } from "./db/test-db";
import test, { before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import type { ReactElement } from "react";
import { db } from "./db";
import { decks, deckPermissions, departments, members, orgs, publications, users } from "./db/schema";
import { createPageVersion, publishDeck } from "./publish";

const URL = "https://allpage.example/p/abc";
const FULL: Record<Kind, Partial<Project>> = { slides: { markdown: "# 封面\n" }, page: { versionId: "v1" } };
const WINDOW: Record<Kind, string> = { slides: "Publish & share", page: "Publish" };
const MAKES = "Publishing gives you a short link and a QR code to paste into WhatsApp or email.";
const access = ACCESS as { level: string; docDefaults: Record<string, unknown> };

beforeEach(() => { access.level = "manage"; access.docDefaults.externalShare = true; });

/** What the share window says before the people in it. */
const top = (text: string) => text.slice(text.lastIndexOf("Share") + 5, text.indexOf("Add collaborators"));
/** The studio with the share window open, as the phone's menu and the button both open it. */
async function shared(kind: Kind, has: Partial<Project> = FULL[kind], lang: "en" | "zh" = "en") {
  const tab = await openTab(kind, has, { lang, search: "?tab=share" });
  assert.equal(tab.window(), lang === "en" ? "Share" : "分享");
  return tab;
}

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: published, the share window begins with the link, and copies it`, async () => {
    const tab = await shared(kind, { ...FULL[kind], published: true });
    assert.equal(top(tab.text()), `Short link${URL}Copy link`);
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
    await tab.press("Copy link");
    assert.deepEqual(copied, [URL]);
    assert.match(top(tab.text()), /Copied/);
  });

  test(`${kind}: not published, it says what publishing gives, and its button leads to that window, which stays`, async () => {
    const tab = await shared(kind);
    assert.equal(top(tab.text()), `${MAKES}Publish`);
    await tab.pressInWindow("Publish");
    assert.equal(tab.window(), WINDOW[kind]);
    await tab.closeWindow();
    assert.equal(tab.window(), null);
  });

  test(`${kind}: a link that has expired is not handed out`, async () => {
    const tab = await shared(kind, { ...FULL[kind], published: true, expired: true });
    assert.equal(top(tab.text()), "Link expiredPublish");
  });

  test(`${kind}: what cannot be published now says why, in place of the button`, async () => {
    assert.equal(top((await shared(kind, {})).text()), "Nothing here yet.");
    const writing = await openTab(kind, FULL[kind]);
    await writing.type("shorter");
    await writing.send();
    await writing.press("Share");
    assert.equal(top(writing.text()), "The AI is writing");
    access.docDefaults.externalShare = false;
    assert.equal(top((await shared(kind)).text()), "External sharing is turned off for the company or department space");
    access.docDefaults.externalShare = true;
    access.level = "edit";
    assert.equal(top((await shared(kind)).text()), "Only people who can manage this report can create a public link");
  });

  test(`${kind}: an editor has the link that is there; who may only look or download has none and no word of it`, async () => {
    access.level = "edit";
    assert.match(top((await shared(kind, { ...FULL[kind], published: true })).text()), /Copy link/);
    for (const level of ["view", "download"]) for (const published of [true, false]) {
      access.level = level;
      assert.equal(top((await shared(kind, { ...FULL[kind], published })).text()), "", `${level}, ${published}`);
    }
  });
}

const pages = {} as Record<Kind, (p: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) => Promise<unknown>>;
before(async () => {
  await migrated();
  pages.slides = (await import("../app/(studio)/slides/[id]/page")).default;
  pages.page = (await import("../app/(studio)/pages/[id]/page")).default;
});

/** Lin's space, her own or a company, with one project that Lin has published. */
async function space(kind: Kind, personal: boolean) {
  await db.execute(sql`truncate users, orgs cascade`);
  await db.insert(users).values(["lin", "wei"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  const [org] = await db.insert(orgs).values({ id: "o", slug: "o", name: "o", settings: personal ? { personalOf: "lin" } : {} }).returning();
  await db.insert(members).values({ orgId: "o", userId: "lin", role: "admin" });
  const read = async () => (await db.select().from(decks).where(eq(decks.id, "d1")))[0];
  await db.insert(decks).values({ id: "d1", orgId: "o", ownerId: "lin", kind, title: "Offer", lang: "en", theme: "vault", markdown: kind === "slides" ? "# Offer\n" : "" });
  if (kind === "page") await createPageVersion(await read(), "<!DOCTYPE html><html lang=en><title>Offer</title><p>Offer</p></html>", "lin", "", null);
  await publishDeck(await read(), org, "lin");
}
const joins = (role: "admin" | "rep" = "rep") => db.insert(members).values({ orgId: "o", userId: "wei", role });
const urlsIn = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(urlsIn);
  const props = (node as ReactElement<{ url?: string; children?: unknown }> | null)?.props;
  return props ? [...(props.url ? [props.url] : []), ...urlsIn(props.children)] : [];
};
/** Lin's share window, as the server answers it. */
const opened = async (kind: Kind) => (await actAs("lin", async () => {
  const tab = await shared(kind);
  await answered(tab, () => /Company admins/.test(tab.text()));
  return tab;
})).value!;
/** The database takes longer than the tab waits. */
const answered = async (tab: Tab, there: () => boolean) => { for (let i = 0; i < 200 && !there(); i++) await tab.does(() => {}); };

for (const kind of ["slides", "page"] as const) {
  test(`${kind}: the studio gets the link of the publish window, and somebody who may not open that window does not get it at all`, async () => {
    await space(kind, false);
    await joins();
    const [{ slug }] = await db.select().from(publications);
    const props = async (who: string) => ((await actAs(who, () => pages[kind]({ params: Promise.resolve({ id: "d1" }), searchParams: Promise.resolve({}) }))).value as ReactElement<Record<string, unknown>>).props;
    const link = async (who: string) => ((await props(who))[kind === "slides" ? "publication" : "published"] as { url: string } | null)?.url;
    const { publish } = (await props("lin")).slots as { publish: ReactElement };
    const url = await link("lin");
    assert.ok(url?.endsWith(`/p/${slug}`), url);
    const { value: panel } = await actAs("lin", () => (publish.type as (p: unknown) => Promise<ReactElement>)(publish.props));
    assert.deepEqual(urlsIn(panel), [url], "the publish window has the same one");
    for (const level of ["view", "download"] as const) {
      await db.delete(deckPermissions);
      await db.insert(deckPermissions).values({ deckId: "d1", principalKind: "user", principalId: "wei", level });
      assert.ok(!JSON.stringify(await props("wei"), (k, v) => (k === "_owner" || k === "_store" ? undefined : v)).includes(slug), level);
    }
  });

  test(`${kind}: alone in one's own space there is nobody to choose for; with a colleague or a department there is, and "everyone" can be taken back`, async () => {
    const read = async () => (await db.select().from(decks))[0].visibility;
    await space(kind, true);
    const alone = (await opened(kind)).text();
    assert.match(alone, /lin.*Company admins/, "the rest of the window has arrived");
    assert.doesNotMatch(alone, /Visibility/);
    for (const more of [() => joins(), () => db.insert(departments).values({ id: "dep", orgId: "o", name: "Sales" })]) {
      await space(kind, true);
      await db.update(decks).set({ visibility: "org" });
      await more();
      const tab = await opened(kind);
      assert.equal(tab.attr("Whole company", "aria-checked"), true);
      const chosen = () => tab.attr("Private", "aria-checked") === true;
      await actAs("lin", async () => { await tab.press("Private"); await answered(tab, chosen); });
      assert.ok(chosen());
      assert.equal(await read(), "private");
    }
    await space(kind, false);
    assert.match((await opened(kind)).text(), /Visibility/, "a company of one keeps it");
  });

  test(`${kind}: alone in one's own space, what everyone may see can always be taken back, and the choice stays until the window is closed`, async () => {
    await space(kind, true);
    await db.update(decks).set({ visibility: "org" });
    const tab = await opened(kind);
    assert.match(tab.text(), /Visibility/, "the choice is there");
    const choose = async (name: string, saved: string) => {
      const chosen = () => tab.text().includes("Visibility") && tab.attr(name, "aria-checked") === true && !tab.disabled(name);
      await actAs("lin", async () => { await tab.press(name); await answered(tab, chosen); });
      assert.equal((await db.select().from(decks))[0].visibility, saved);
      assert.match(tab.text(), /Visibility/, `the choice is still there after ${name}`);
      assert.deepEqual(["Department space", "Private", "Whole company"].filter((n) => tab.attr(n, "aria-checked")), [name]);
    };
    await choose("Private", "private");
    await choose("Whole company", "org");
    await choose("Department space", "inherit");
    await choose("Private", "private");
    await tab.closeWindow();
    await actAs("lin", async () => { await tab.press("Share"); await answered(tab, () => /Company admins/.test(tab.text())); });
    assert.match(tab.text(), /lin.*Company admins/);
    assert.doesNotMatch(tab.text(), /Visibility/, "opened again, there is nobody to choose for");
  });
}
