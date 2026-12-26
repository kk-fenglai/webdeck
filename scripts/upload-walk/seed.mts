// Temporary: made-up companies for the walk of fix/upload-status, and a way to keep the server at the moment before it is done.
import { asc, eq, sql } from "drizzle-orm";
import { db } from "../../apps/web/lib/db/index";
import { blobs, decks, knowledgeFiles, members, orgs, productCards, users } from "../../apps/web/lib/db/schema";
import type { Lang } from "../../apps/web/lib/i18n/core";
import { createPageVersion } from "../../apps/web/lib/publish";

/**
 * While walk_holds has a company's id, its extractions have their cards but are not done; while it has a project's
 * id, the AI has written there but nothing is saved. A hold that was forgotten ends after two minutes.
 */
const HOLDS = [
  "create table if not exists walk_holds (id text primary key)",
  `create or replace function walk_wait() returns trigger language plpgsql as $$
   begin
     for i in 1..2400 loop
       exit when not exists (select 1 from walk_holds where id = to_jsonb(new) ->> tg_argv[0]);
       perform pg_sleep(0.05);
     end loop;
     return new;
   end $$`,
  "create or replace trigger walk_extraction before update on knowledge_files for each row when (new.status = 'ready' and old.status = 'extracting') execute function walk_wait('org_id')",
  "create or replace trigger walk_turn before insert on deck_versions for each row execute function walk_wait('deck_id')",
];
export const prepare = async () => { for (const statement of HOLDS) await db.execute(sql.raw(statement)); };
export const hold = (id: string) => db.execute(sql`insert into walk_holds values (${id}) on conflict do nothing`);
export const release = (id: string) => db.execute(sql`delete from walk_holds where id = ${id}`);

const SLIDES = "# Cups\n\nHello\n\n---\n\n## Terms\n\n- 45 days";
const PAGE = '<!DOCTYPE html><html lang="en"><head><title>Offer</title></head><body><h1>Offer</h1></body></html>';

/** A company with two admins, and a project of each kind that belongs to Ann. */
export async function company(id: string, lang: Lang) {
  const ann = `${id}-ann`, bob = `${id}-bob`;
  await db.insert(users).values([{ id: ann, email: `${ann}@example.com`, name: "Ann Lin", lang }, { id: bob, email: `${bob}@example.com`, name: "Bob Ma", lang }]);
  await db.insert(orgs).values({ id, slug: id, name: `Kaiyue ${id}` });
  await db.insert(members).values([ann, bob].map((userId) => ({ orgId: id, userId, role: "admin" as const })));
  const [slides, page] = await db.insert(decks).values((["slides", "page"] as const).map((kind) => ({ id: `${id}-${kind}`, orgId: id, ownerId: ann, kind, title: `Offer ${kind}`, lang: "en", markdown: kind === "slides" ? SLIDES : "" }))).returning();
  await createPageVersion(page, PAGE, ann, "", null);
  return { id, ann, bob, slides: { id: slides.id, path: `/slides/${slides.id}` }, page: { id: page.id, path: `/pages/${page.id}` } };
}
export type Company = Awaited<ReturnType<typeof company>>;

export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
/** A price list that was read; `created` and `updated` are minutes ago. */
export async function add(org: Company, name: string, status: "uploaded" | "extracting", created: number, updated: number) {
  const pages = [{ page: 1, text: "A1=Model | B1=Price\nA2=K-200 | B2=1180" }];
  return (await db.insert(knowledgeFiles).values({ orgId: org.id, name, kind: "csv", size: 40, status, pages, pageCount: 1, uploadedBy: org.ann, createdAt: ago(created), updatedAt: ago(updated) }).returning())[0].id;
}
/** Another window has just started this file. */
export const take = (id: string) => db.update(knowledgeFiles).set({ status: "extracting", updatedAt: new Date() }).where(eq(knowledgeFiles.id, id));
export const takenAt = async (id: string) => (await db.select({ at: knowledgeFiles.updatedAt }).from(knowledgeFiles).where(eq(knowledgeFiles.id, id)))[0].at.getTime();

export const filesOf = (org: Company) => db.select({ id: knowledgeFiles.id, name: knowledgeFiles.name, status: knowledgeFiles.status }).from(knowledgeFiles).where(eq(knowledgeFiles.orgId, org.id)).orderBy(asc(knowledgeFiles.createdAt));
export const specsOf = async (org: Company) => (await db.select({ specs: productCards.specs }).from(productCards).where(eq(productCards.orgId, org.id))).flatMap((c) => Object.keys(c.specs));
/** What was sent to storage for this company is gone from it. */
export const loseStored = (org: Company) => db.delete(blobs).where(sql`${blobs.key} like ${`${org.id}/%`}`);
export const project = async (id: string) => (await db.select().from(decks).where(eq(decks.id, id)))[0];
