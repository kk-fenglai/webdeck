// Someone who changed what is published sees that readers still have the old version, and takes it to them with one press.
// The publish window itself, on a real database, used in the tab of ./test-studio; and the button of both studios.
import { actAs } from "./test-session";
import { openTab, type Kind, type Project, type Tab } from "./test-studio";
import { migrated } from "./db/test-db";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { isValidElement, type ReactElement } from "react";
import { verifyPassword } from "./crypto";
import { db } from "./db";
import { decks, deckPermissions, deckVersions, members, orgs, publications, users } from "./db/schema";
import { createPageVersion, publishDeck, revokePublication } from "./publish";

const KINDS: Kind[] = ["slides", "page"];
const FULL: Record<Kind, Partial<Project>> = { slides: { markdown: "# 封面\n" }, page: { versionId: "v1" } };
const STALE = "Readers still see the old version.";

for (const kind of KINDS) test(`${kind}: the button above says whether readers have the old version`, async () => {
  for (const [has, name, black] of [[{}, "Publish", true], [{ published: true }, "Link settings", false], [{ published: true, outdated: true }, "Publish update", true]] as const) {
    const tab = await openTab(kind, { ...FULL[kind], ...has });
    assert.equal(String(tab.button(name).props.className).includes("btn-primary"), black, name);
  }
});

const pages = {} as Record<Kind, (p: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) => Promise<unknown>>;
let publicRoute: typeof import("../app/p/[slug]/route");
before(async () => {
  await migrated();
  pages.slides = (await import("../app/(studio)/slides/[id]/page")).default;
  pages.page = (await import("../app/(studio)/pages/[id]/page")).default;
  publicRoute = await import("../app/p/[slug]/route");
});

const html = (text: string) => `<!DOCTYPE html><html lang=en><title>Offer</title><p>${text}</p></html>`;
const read = async () => (await db.select().from(decks))[0];
const link = async () => (await db.select().from(publications))[0];
/** What readers get. */
const online = async () => { const [v] = await db.select().from(deckVersions).where(eq(deckVersions.id, (await link()).versionId)); return v.markdown + v.html; };
const write = async (kind: Kind, text: string) => {
  const deck = await read();
  if (kind === "page") await createPageVersion(deck, html(text), "lin", "", deck.currentVersionId);
  else await db.update(decks).set({ markdown: `# Offer\n\n${text}\n` });
};
/** Lin's company with one project; "live" has been published, "changed" was written again since. */
async function project(kind: Kind, state: "new" | "live" | "changed", settings: Parameters<typeof publishDeck>[3] = {}) {
  await db.execute(sql`truncate users, orgs cascade`);
  await db.insert(users).values(["lin", "wei"].map((id) => ({ id, email: `${id}@example.com`, name: id })));
  const [org] = await db.insert(orgs).values({ id: "o", slug: "o", name: "o" }).returning();
  await db.insert(members).values([{ orgId: "o", userId: "lin", role: "admin" }, { orgId: "o", userId: "wei", role: "rep" }]);
  await db.insert(decks).values({ id: "d1", orgId: "o", ownerId: "lin", kind, title: "Offer", lang: "en", theme: "vault", markdown: "" });
  await write(kind, "First");
  if (state !== "new") await publishDeck(await read(), org, "lin", settings);
  if (state === "changed") await write(kind, "Second");
}
type Studio = { slots: { publish: ReactElement }; publication?: { outdated?: boolean } | null; published?: { outdated?: boolean } | null };
const studio = async (kind: Kind, who = "lin", query = {}) => ((await actAs(who, () => pages[kind]({ params: Promise.resolve({ id: "d1" }), searchParams: Promise.resolve(query) }))).value as ReactElement<Studio>).props;
const behind = async (kind: Kind) => { const p = await studio(kind); return (p.publication ?? p.published)?.outdated; };

/** The window with the server's panel in it; each `press` sends the form of a button and reads the panel again. */
async function opened(kind: Kind, who = "lin", first = {}) {
  let query: Record<string, string> = first;
  const tab = await openTab(kind, {}, { screen: async () => {
    const { publish } = (await studio(kind, who, query)).slots;
    const { value } = await actAs(who, () => (publish.type as (p: unknown) => Promise<ReactElement>)(publish.props));
    assert.ok(isValidElement(value));
    return value;
  } });
  const up = (name: string, tag: string) => { let n = tab.element(name).parentNode; while (n && n.tagName !== tag) n = n.parentNode; return n; };
  const root = () => { let n = tab.element("Copy link"); while (n.parentNode) n = n.parentNode; return n; };
  return {
    tab, root,
    press: async (name: string) => {
      const form = up(name, "FORM")!;
      await actAs(who, async () => {
        await tab.does(() => form.props.onSubmit!({ preventDefault() {} }));
        for (let i = 0; i < 200 && form.all().some((n) => n.props["aria-busy"] === true); i++) await tab.does(() => {});
      });
      query = Object.fromEntries(new URLSearchParams(tab.search()));
    },
    fill: async (values: Record<string, string>) => { for (const [name, value] of Object.entries(values)) await tab.does(() => input(tab, name).props.onChange!({ target: { value, checked: value === "on" } })); },
    /** What is read without opening "More settings". */
    outside: () => { const all = root().textContent, inside = root().all().find((n) => n.tagName === "DETAILS")?.textContent ?? ""; return all.replace(inside, "|"); },
  };
}
const input = (tab: Tab, name: string) => {
  let n = tab.element("Copy link"); while (n.parentNode) n = n.parentNode;
  return n.all().find((e) => e.tagName === "INPUT" && (e.props.name === name || (name === "wants password" && e.props["data-pw-toggle"] !== undefined)))!;
};
const count = (text: string, part: string) => text.split(part).length - 1;

for (const kind of KINDS) {
  test(`${kind}: the studio is told that readers have the old version, by what they see and not by a version's number`, async () => {
    await project(kind, "live");
    assert.equal(await behind(kind), false);
    await write(kind, "Second");
    assert.equal(await behind(kind), true);
    await write(kind, "First");
    assert.equal(await behind(kind), false, "written back to what readers have");
    await db.update(decks).set({ title: "Another name" });
    assert.equal(await behind(kind), true, "the name is what readers see too");
    await revokePublication("d1");
    const p = await studio(kind);
    assert.equal(p.publication ?? p.published ?? null, null);
  });

  test(`${kind}: the window begins with that and one button, and pressing it is all there is to do`, async () => {
    await project(kind, "changed");
    const w = await opened(kind), text = w.root().textContent;
    assert.ok(text.startsWith(STALE), text.slice(0, 80));
    assert.equal(count(text, "Publish update"), 1);
    assert.ok(text.indexOf("Publish update") < text.indexOf("Short link"));
    await w.press("Publish update");
    assert.match(await online(), /Second/);
    const after = await opened(kind, "lin", { published: "1" });
    assert.match(after.root().textContent, /^Published v2\./);
    assert.ok(!after.root().textContent.includes(STALE));
    assert.ok(after.tab.scrolled().some((t) => t.startsWith("Published v2.")), "the answer is brought into view");
  });

  test(`${kind}: an update leaves settings somebody is in the middle of as they are, not saved and not lost`, async () => {
    await project(kind, "changed");
    const w = await opened(kind);
    assert.ok(!w.root().textContent.includes("Not saved yet"));
    await w.fill({ "wants password": "on", password: "half-typ", expiresAt: "2031-02-03" });
    assert.match(w.root().textContent, /More settingsNot saved yet/);
    await w.press("Publish update");
    assert.match(await online(), /Second/);
    const { passwordHash, expiresAt } = await link();
    assert.deepEqual([passwordHash, expiresAt], [null, null]);
    assert.deepEqual([input(w.tab, "password").props.value, input(w.tab, "expiresAt").props.value], ["half-typ", "2031-02-03"]);
    assert.match(w.root().textContent, /More settingsNot saved yet/);
  });

  test(`${kind}: saving the settings does not take the new content to readers`, async () => {
    await project(kind, "changed");
    const w = await opened(kind), { version } = await link();
    await w.fill({ "wants password": "on", password: "a-made-up-one" });
    await w.press("Save settings");
    const now = await link();
    assert.ok(await verifyPassword("a-made-up-one", now.passwordHash!));
    assert.equal(now.version, version);
    assert.doesNotMatch(await online(), /Second/);
    assert.equal(await behind(kind), true);
  });

  test(`${kind}: settings of a link that was revoked meanwhile are refused, and it stays revoked`, async () => {
    await project(kind, "live");
    const w = await opened(kind);
    await revokePublication("d1");
    await w.fill({ requireEmail: "on" });
    await w.press("Save settings");
    assert.match(w.root().textContent, /Link revoked/);
    assert.deepEqual([(await link()).requireEmail, !!(await link()).revokedAt], [false, true]);
    const { value } = await actAs("lin", async () => (await studio(kind)).slots.publish);
    const gone = await openTab(kind, {}, { screen: async () => (await actAs("lin", () => (value!.type as (p: unknown) => Promise<ReactElement>)(value!.props))).value });
    assert.ok(gone.scrolled().some((t) => t.startsWith("Link revoked")), "the answer is brought into view");
  });

  test(`${kind}: who can open the link is read without opening the settings`, async () => {
    const says = async (settings: object) => { await project(kind, "live", settings); return (await opened(kind)).outside(); };
    assert.match(await says({}), /Anyone with the link can open it/);
    const guarded = await says({ password: "a-made-up-one", expiresAt: new Date("2031-01-31T12:00:00Z"), requireEmail: true });
    assert.match(guarded, /Opening it needs the password · Ask for an email before viewing · expires on 31 Jan 2031/);
    assert.doesNotMatch(guarded, /Anyone/);
    const over = await says({ expiresAt: new Date("2020-01-31T12:00:00Z") });
    assert.match(over, /Link expired/);
    assert.doesNotMatch(over, /Anyone/);
  });

  test(`${kind}: outside are the link, its code and the ways to publish and revoke; the rest is under "More settings"`, async () => {
    await project(kind, "live");
    const w = await opened(kind), text = w.outside();
    for (const name of ["Copy link", "Download SVG", "Revoke link"]) assert.ok(text.includes(name), name);
    for (const name of ["Require a password", "Expires on", "Save settings", "Open link"]) assert.ok(!text.includes(name), name);
    assert.equal(w.root().all().find((n) => n.tagName === "A" && n.textContent.includes("/p/"))?.props.target, "_blank");
    const more = w.root().all().find((n) => n.tagName === "DETAILS")!;
    assert.ok(more.textContent.includes("Require a password") && more.textContent.includes("Save settings"));
    assert.equal(more.props.open, false);
    // the browser says which field is wrong, and cannot in what is folded away
    (more.props.onInvalidCapture as () => void)();
    assert.equal(more.open, true);
    await project(kind, "live", { expiresAt: new Date("2020-01-31T12:00:00Z") });
    assert.equal((await opened(kind)).root().all().find((n) => n.tagName === "DETAILS")!.props.open, true, "an expired link: the day to change is there at once");
  });

  test(`${kind}: who may only edit can update, and has neither the settings nor the way to revoke`, async () => {
    await project(kind, "changed");
    await db.insert(deckPermissions).values({ deckId: "d1", principalKind: "user", principalId: "wei", level: "edit" });
    const w = await opened(kind, "wei"), text = w.root().textContent;
    for (const name of ["Require a password", "Save settings", "Revoke link"]) assert.ok(!text.includes(name), name);
    await w.press("Publish update");
    assert.match(await online(), /Second/);
    const { value } = await actAs("wei", async () => { const edits = { requireEmail: { was: "", now: "on" } }; return kind === "slides" ? (await import("../app/(admin)/slides/actions")).saveSlidesLink("d1", "UTC", edits) : (await import("../app/(admin)/pages/actions")).savePageLink("d1", "UTC", edits); });
    assert.deepEqual([value!.ok, (await link()).requireEmail], [false, false]);
  });
}

test("slides: a customer or a brand colour set since is something readers do not have yet", async () => {
  await project("slides", "live");
  await db.update(decks).set({ customerName: "Müller & Co" });
  assert.equal(await behind("slides"), true);
  await db.update(decks).set({ customerName: null });
  assert.equal(await behind("slides"), false);
  await db.update(orgs).set({ brand: { primary: "#aa0000" } });
  assert.equal(await behind("slides"), true);
});

const previewMeta = (doc: string) => ({
  siteName: doc.match(/<meta property="og:site_name" content="([^"]*)">/)?.[1],
  ogDesc: doc.match(/<meta property="og:description" content="([^"]*)">/)?.[1],
  desc: doc.match(/<meta name="description" content="([^"]*)">/)?.[1],
  ogTitle: doc.match(/<meta property="og:title" content="([^"]*)">/)?.[1],
});

async function fetchPublic() {
  const { slug } = await link();
  const { value } = await actAs("", () => publicRoute.GET(new NextRequest(`http://localhost:3000/p/${slug}`), { params: Promise.resolve({ slug }) }), { session: "" });
  assert.equal(value!.status, 200);
  return value!.text();
}

for (const kind of KINDS) {
  test(`${kind}: changing company name marks outdated, Save settings keeps old preview/version, and Publish update updates link preview OG metadata`, async () => {
    await project(kind, "live");
    await db.update(orgs).set({ brand: { companyName: "Acme Old" } });
    // republish once so the live link starts with "Acme Old"
    const [org] = await db.select().from(orgs);
    await publishDeck(await read(), org, "lin");
    assert.equal(await behind(kind), false);

    const before = previewMeta(await fetchPublic());
    assert.equal(before.siteName, "Acme Old");
    assert.equal(before.ogTitle, "Offer");
    assert.ok(before.ogDesc?.includes("Acme Old"), `og:description should contain Acme Old, got ${before.ogDesc}`);
    assert.ok(before.desc?.includes("Acme Old"), `description should contain Acme Old, got ${before.desc}`);

    // rename company via brand.companyName -> must be marked outdated
    await db.update(orgs).set({ brand: { companyName: "Acme New" } });
    assert.equal(await behind(kind), true, "company name change must mark live link outdated");

    // Save settings only must NOT publish the new company name or bump version
    const { version } = await link();
    const w = await opened(kind);
    await w.fill({ requireEmail: "on" });
    await w.press("Save settings");
    assert.equal((await link()).requireEmail, true);
    assert.equal((await link()).version, version, "Save settings must not bump version");
    assert.equal(await behind(kind), true, "still outdated after Save settings");
    // clear requireEmail so public fetch isn't gated, then verify preview is still old
    await db.update(publications).set({ requireEmail: false });
    const afterSave = previewMeta(await fetchPublic());
    assert.equal(afterSave.siteName, "Acme Old", "Save settings must not change online link preview");

    // Publish update -> link preview OG/metadata updates and outdated clears
    const w2 = await opened(kind);
    await w2.press("Publish update");
    assert.equal(await behind(kind), false, "up to date after Publish update");
    const afterUpdate = previewMeta(await fetchPublic());
    assert.equal(afterUpdate.siteName, "Acme New");
    assert.ok(afterUpdate.ogDesc?.includes("Acme New"), `og:description should contain Acme New, got ${afterUpdate.ogDesc}`);
    assert.ok(afterUpdate.desc?.includes("Acme New"), `description should contain Acme New, got ${afterUpdate.desc}`);

    // clearing brand.companyName and changing org.name also marks outdated and updates preview
    await db.update(orgs).set({ name: "Renamed Corp", brand: {} });
    assert.equal(await behind(kind), true, "org.name change must mark live link outdated");
    const w3 = await opened(kind);
    await w3.press("Publish update");
    assert.equal(await behind(kind), false);
    const afterOrgRename = previewMeta(await fetchPublic());
    assert.equal(afterOrgRename.siteName, "Renamed Corp");
    assert.ok(afterOrgRename.ogDesc?.includes("Renamed Corp"));
  });

  test(`${kind}: an expired outdated link keeps "Publish update" without saying readers see the old version`, async () => {
    await project(kind, "changed", { expiresAt: new Date("2020-01-31T12:00:00Z") });
    const w = await opened(kind), text = w.root().textContent;
    assert.ok(!text.includes(STALE), "must not claim readers see the old version when link is expired");
    assert.equal(count(text, "Publish update"), 1);
    await w.press("Publish update");
    assert.match(await online(), /Second/);
  });
}
