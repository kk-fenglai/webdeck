// Temporary: made-up companies for the walk of fix/small-access. `tag` tells one part's from another's.
import { eq } from "drizzle-orm";
import { hashEmailToken, newEmailChange } from "../../apps/web/lib/account";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckVersions, departmentMembers, departments, members, orgs, publications, users, visitors, visits } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion, publishDeck, type PublishSettings } from "../../apps/web/lib/publish";

export const PASSWORD = "walk-only-1234";
const HOUR = 60 * 60_000;

/** Someone who asked for another sign-in address, without a mail. */
export async function asking(tag: string, who: string, { late = false } = {}) {
  const change = newEmailChange(new Date(Date.now() - (late ? 25 * HOUR : 0)));
  const id = `${tag}-${who}`, to = `${id}-new@example.com`;
  await db.insert(users).values({ id, email: `${id}@example.com`, pendingEmail: to, pendingEmailHash: change.hash, pendingEmailExpires: change.expiresAt });
  return { id, to, token: change.token };
}
export const account = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
export const pendingOf = async (id: string, token: string) => (await account(id)).pendingEmailHash === hashEmailToken(token);

type Deck = { id: string; owner: string; visibility: "private" | "inherit" | "org"; department?: string; opens: number; draft?: boolean };
/** Who may open what: Ann hers, the sales department's and the company's; Ben also the export department's. */
const DECKS: Deck[] = [
  { id: "ann-private", owner: "ann", visibility: "private", opens: 1 },
  { id: "ben-private", owner: "ben", visibility: "private", opens: 25 }, // the latest 25 openings: more than the 20 shown
  { id: "ben-sales", owner: "ben", visibility: "inherit", department: "sales", opens: 0 },
  { id: "ben-export", owner: "ben", visibility: "inherit", department: "export", opens: 1 },
  { id: "boss-org", owner: "boss", visibility: "org", opens: 2 },
  { id: "ann-draft", owner: "ann", visibility: "private", opens: 0, draft: true },
  { id: "boss-draft", owner: "boss", visibility: "private", opens: 0, draft: true },
];
export const NAMES = { boss: "Boss Chen", ann: "Ann Lin", ben: "Ben Zhao", mover: "Mei Sun", owner: "Owner Wu", newcomer: "Newcomer Li", sender: "Sender He" };

export async function companies(tag: string, lang: Lang) {
  const id = (what: string) => `${tag}-${what}`, title = (deck: string) => `Offer ${id(deck)}.`;
  await db.insert(users).values(Object.entries(NAMES).map(([who, name]) => ({ id: id(who), email: `${id(who)}@example.com`, name, lang })));
  const company = async (what: string, admin: string, reps: string[]) => {
    const [org] = await db.insert(orgs).values({ id: id(what), slug: id(what), name: `Kaiyue ${id(what)}`, brand: { companyName: `Kaiyue ${id(what)}` } }).returning();
    await db.insert(members).values([admin, ...reps].map((who) => ({ orgId: org.id, userId: id(who), role: who === admin ? "admin" as const : "rep" as const })));
    return org;
  };
  const slides = async (org: string, list: Deck[]) => {
    for (const [i, d] of list.entries()) {
      const deckId = id(d.id), version = `v-${deckId}`, pub = `p-${deckId}`, visitor = `r-${deckId}`;
      await db.insert(decks).values({ id: deckId, orgId: org, ownerId: id(d.owner), kind: "slides", title: title(d.id), customerName: `Customer ${deckId}.`, lang: "en", visibility: d.visibility, departmentId: d.department ? id(d.department) : null, status: d.draft ? "draft" : "published" });
      if (d.draft) continue;
      await db.insert(deckVersions).values({ id: version, deckId, version: 1, markdown: "", html: "" });
      await db.insert(publications).values({ id: pub, deckId, orgId: org, slug: deckId, versionId: version, version: 1, publishedAt: new Date(Date.now() - HOUR) });
      if (!d.opens) continue;
      await db.insert(visitors).values({ id: visitor, publicationId: pub, vid: "device" });
      const age = d.id === "ben-private" ? 0 : 10 + i;
      await db.insert(visits).values(Array.from({ length: d.opens }, (_, n) => ({ id: `o-${deckId}-${n}`, visitorId: visitor, publicationId: pub, startedAt: new Date(Date.now() - (age * 60 + n) * 1000) })));
    }
  };

  const shared = await company("shared", "boss", ["ann", "ben", "mover"]);
  await db.insert(departments).values(["sales", "export"].map((d) => ({ id: id(d), orgId: shared.id, name: d })));
  await db.insert(departmentMembers).values([["sales", "ann"], ["sales", "ben"], ["export", "ben"]].map(([d, who]) => ({ departmentId: id(d), userId: id(who) })));
  await slides(shared.id, DECKS);

  // nothing in this one is open to the newcomer
  const closed = await company("closed", "owner", ["newcomer"]);
  await slides(closed.id, [{ id: "owner-private", owner: "owner", visibility: "private", opens: 3 }]);

  const sending = await company("sending", "sender", []);
  /** A link whose title and customer are nobody's business before the password. */
  const link = async (kind: "slides" | "page", settings: PublishSettings) => {
    const slug = id(`${kind}-${settings.password ? "password" : "email"}`), secret = `SECRET quote for Mueller ${kind}`;
    let [deck] = await db.insert(decks).values({ id: slug, orgId: sending.id, ownerId: id("sender"), kind, title: secret, customerName: "Mueller GmbH", lang, markdown: kind === "slides" ? `# ${secret}\n\nHello` : "" }).returning();
    if (kind === "page") {
      await createPageVersion(deck, `<!DOCTYPE html><html lang="${lang}"><head><title>${secret}</title></head><body><h1>${secret}</h1></body></html>`, id("sender"), "", null);
      [deck] = await db.select().from(decks).where(eq(decks.id, deck.id));
    }
    const pub = await publishDeck(deck, sending, id("sender"), settings);
    await db.update(publications).set({ slug }).where(eq(publications.id, pub.id));
    return { path: `/p/${slug}`, secret, company: sending.name };
  };
  return { id, title, shared, closed, link };
}
