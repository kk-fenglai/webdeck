// Temporary: the made-up company the walk of fix/link-expiry looks at, and its links' moments read straight from PostgreSQL.
import { eq, sql } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { decks, deckVersions, members, orgs, publications, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";

export const WORD = "Cups for spring";
const PAGE = `<!DOCTYPE html><html lang="en"><head><title>${WORD}</title></head><body><h1>${WORD}</h1><p>45 days</p></body></html>`;

/** Two admins, and slides and a free page that were never published. */
export async function seed(name: string, lang: Lang) {
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: name }).returning();
  const person = async (who: string) => {
    const [user] = await db.insert(users).values({ email: `${name}-${who}@example.com`, name: who, lang }).returning();
    await db.insert(members).values({ orgId: org.id, userId: user.id, role: "admin" });
    return user.id;
  };
  const lin = await person("Lin"), ana = await person("Ana");
  const slides = (await db.insert(decks).values({ orgId: org.id, ownerId: lin, kind: "slides", title: WORD, lang: "en", markdown: `# ${WORD}\n\nHello\n\n---\n\n## Terms\n\n- 45 days` }).returning())[0].id;
  const page = (await db.insert(decks).values({ orgId: org.id, ownerId: lin, kind: "page", title: WORD, lang: "en", markdown: "" }).returning())[0].id;
  const [version] = await db.insert(deckVersions).values({ deckId: page, version: 1, markdown: "", html: PAGE, slides: 1, slideTitles: [WORD], createdBy: lin }).returning();
  await db.update(decks).set({ currentVersionId: version.id }).where(eq(decks.id, page));
  return { lin, ana, projects: [{ kind: "slides", id: slides, path: `/slides/${slides}` }, { kind: "page", id: page, path: `/pages/${page}` }] };
}
export type Company = Awaited<ReturnType<typeof seed>>;
export type Project = Company["projects"][number];

/** The moment as the database holds it, in UTC, not as the site's code reads it: "2027-12-31T15:59:59.000", or null. */
export async function stored(id: string): Promise<string | null> {
  const { rows } = (await db.execute(sql`select to_char(expires_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS') as at from publications where deck_id = ${id}`)) as unknown as { rows: { at: string | null }[] };
  if (rows.length !== 1) throw new Error(`${rows.length} links instead of 1`);
  return rows[0].at;
}
/** Writes a moment without the site, as a link set before this change has it. */
export const write = (id: string, moment: string) => db.execute(sql`update publications set expires_at = ${moment}::timestamp where deck_id = ${id}`);
export const linkOf = async (id: string) => (await db.select().from(publications).where(eq(publications.deckId, id)))[0];
export const openToAll = (id: string) => db.update(publications).set({ passwordHash: null, requireEmail: false }).where(eq(publications.deckId, id));
