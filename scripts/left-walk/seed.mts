// Temporary: made-up companies for the walk of fix/left-members. In each, Lin works for Boss next to Rep, and the same people are in a second company.
import { eq, inArray, sql } from "drizzle-orm";
import { hashToken } from "../../apps/web/lib/api-tokens";
import { db } from "../../apps/web/lib/db/index";
import { apiTokens, deckPermissions, decks, departmentMembers, departments, members, notifyChannels, orgs, publications, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion, publishDeck } from "../../apps/web/lib/publish";

export type Kind = "slides" | "page";
/** Never asked for: the walk answers it itself. */
export const CHAT = "https://whatsapp.example.com/walk";
const SLIDES = `# Cups for spring\n\nFirst part.\n\n---\n\n## Prices\n\n[Chat with us](${CHAT})`;
const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Cups for spring</title></head><body><h1>Cups for spring</h1><p>First part.</p></body></html>`;

/** Its service's own address, which this machine answers itself; the key says which robot it is. */
export const robot = (key: string) => `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${key}`;
export const token = (name: string) => `wd_${name.replace(/[^\w-]/g, "").padEnd(43, "0")}`;

export async function company(tag: string, lang: Lang) {
  const id = (what: string) => `${tag}-${what}`, email = (who: string) => `${tag}-${who}@example.com`;
  const NAMES = { lin: "Lin Wei", boss: "Boss Chen", boss2: "Second Boss", rep: "Rep Zhao" };
  const people = Object.keys(NAMES) as (keyof typeof NAMES)[];
  await db.insert(users).values(people.map((who) => ({ id: id(who), email: email(who), name: NAMES[who], lang })));
  const place = async (o: "a" | "b") => {
    const org = id(o);
    const [row] = await db.insert(orgs).values({ id: org, slug: org, name: `Kaiyue ${org}`, brand: { companyName: `Kaiyue ${org}` } }).returning();
    await db.insert(members).values(people.map((who) => ({ id: `${org}-${who}`, orgId: org, userId: id(who), role: who.startsWith("boss") ? "admin" as const : "rep" as const })));
    await db.insert(departments).values([{ id: `${org}-sales`, orgId: org, name: "Sales" }, { id: `${org}-old`, orgId: org, name: "Old", archivedAt: new Date() }]);
    await db.insert(departmentMembers).values(["sales", "old"].flatMap((d) => ["lin", "rep"].map((who) => ({ departmentId: `${org}-${d}`, userId: id(who) }))));
    // Rep's own: one shown only to the people named here, one to the department
    const secret = `${org}-secret`, team = `${org}-team`;
    await db.insert(decks).values([{ id: secret, visibility: "private" as const, departmentId: null }, { id: team, visibility: "inherit" as const, departmentId: `${org}-sales` }]
      .map((d) => ({ ...d, orgId: org, ownerId: id("rep"), title: `Cups ${d.id}`, customerName: `${org}-customer`, markdown: SLIDES })));
    await db.insert(deckPermissions).values(["lin", "boss"].map((who) => ({ deckId: secret, principalKind: "user" as const, principalId: id(who), level: "edit" as const })));
    await db.insert(notifyChannels).values([{ orgId: org, userId: id("lin"), type: "wecom", config: { webhook: robot(`${org}-lin`) } }, { orgId: org, userId: id("rep"), type: "wecom", config: { webhook: robot(`${org}-rep`) } }]);
    await db.insert(apiTokens).values(["lin", "rep"].map((who) => ({ userId: id(who), orgId: org, name: `laptop of ${who}`, hash: hashToken(token(`${org}${who}`)), prefix: "wd_" })));
    /** A published project of Lin's. */
    const link = async (what: string, kind: Kind = "slides") => {
      const slug = `${org}-${what}`, title = `Cups ${slug}`;
      let [deck] = await db.insert(decks).values({ id: slug, orgId: org, ownerId: id("lin"), kind, title, lang: "en", customerName: `${org}-customer`, markdown: kind === "slides" ? SLIDES : "" }).returning();
      if (kind === "page") {
        await createPageVersion(deck, PAGE, id("lin"), "", null);
        [deck] = await db.select().from(decks).where(eq(decks.id, deck.id));
      }
      const pub = await publishDeck(deck, row, id("lin"), {});
      await db.update(publications).set({ slug }).where(eq(publications.id, pub.id));
      return { kind, title, slug, pub: pub.id, deck: deck.id, path: `/${kind === "page" ? "pages" : "slides"}/${deck.id}` };
    };
    /** What only this company's people may see: its name, its projects and its customer. */
    const words = [row.name, `Cups ${org}-`, `${org}-customer`];
    return { org, words, name: row.name, secret, team, lin: `${org}-lin`, tokenOf: (who: "lin" | "rep") => token(`${org}${who}`), link };
  };
  return { tag, id, email, names: NAMES, a: await place("a"), b: await place("b") };
}
export type Company = Awaited<ReturnType<typeof company>>;

export const companyRobot = (org: string) => db.insert(notifyChannels).values({ orgId: org, userId: null, type: "wecom", config: { webhook: robot(`${org}-all`) } });

/** Everything both companies have of people, by its table; every row as text. */
export async function all(c: Company): Promise<Record<string, string[]>> {
  const both = [c.a.org, c.b.org];
  const rows = async (t: typeof members, where: ReturnType<typeof inArray>) => (await db.select().from(t).where(where)).map((r) => JSON.stringify(r)).sort();
  const inOrg = (t: { orgId: unknown }) => rows(t as typeof members, inArray((t as typeof members).orgId, both));
  return {
    members: await inOrg(members), api_tokens: await inOrg(apiTokens), notify_channels: await inOrg(notifyChannels), decks: await inOrg(decks), publications: await inOrg(publications),
    department_members: await rows(departmentMembers as never, sql`${departmentMembers.departmentId} like ${c.tag + "-%"}`),
    deck_permissions: await rows(deckPermissions as never, sql`${deckPermissions.deckId} like ${c.tag + "-%"}`),
  };
}
