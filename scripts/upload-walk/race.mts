// Temporary: who gets a file and whose cards stay, when things happen at the same moment on a real PostgreSQL. Each round is a file of its own.
import { actAs, form } from "../../apps/web/lib/test-session";
import { eq, sql } from "drizzle-orm";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { db } from "../../apps/web/lib/db/index";
import { generations, knowledgeFiles, productCards } from "../../apps/web/lib/db/schema";
import { extractCardsForFile, takeFile, type Run } from "../../apps/web/lib/ai/extract";
import * as actions from "../../apps/web/app/(admin)/knowledge/actions";
import { ago, company } from "./seed.mts";

const ROUNDS = Number(process.env.ROUNDS ?? 60), AT_ONCE = 6;
const c = await company(`race-${Date.now()}`, "en");
const table = (...models: string[]) => [{ page: 1, text: ["A1=Model | B1=Price | C1=Cost", ...models.map((m, i) => `A${i + 2}=${m} | B${i + 2}=1180 | C${i + 2}=640`)].join("\n") }];
const add = async (row: Partial<typeof knowledgeFiles.$inferInsert>) => (await db.insert(knowledgeFiles).values({ orgId: c.id, name: "a.csv", kind: "csv", pages: table("OLD-1", "OLD-2"), pageCount: 1, uploadedBy: c.ann, ...row }).returning())[0];
const state = async (id: string) => ({ file: (await db.select().from(knowledgeFiles).where(eq(knowledgeFiles.id, id)))[0], models: (await db.select().from(productCards).where(eq(productCards.fileId, id))).map((x) => x.model).sort() });
/** A click on a button of the page; what it leaves for after the answer goes to `jobs`. */
const press = (run: () => Promise<unknown>, jobs: (() => Promise<unknown>)[]) => actAs(c.ann, () => {
  (workAsyncStorage.getStore() as unknown as { afterContext: object }).afterContext = { after: (job: () => Promise<unknown>) => { jobs.push(job); } };
  return run();
});
/** Both sides start within a few milliseconds of each other, so that over the rounds each gets there first at every point. */
const soon = (ms = 12) => new Promise((r) => setTimeout(r, Math.random() * ms));
let wrong = 0;
async function rounds(what: string, round: () => Promise<unknown>) {
  const bad: unknown[] = [];
  for (let i = 0; i < ROUNDS; i++) { const said = await round(); if (said !== true) bad.push(said); }
  if (bad.length) wrong++;
  console.log(`${bad.length ? "FAIL" : "ok  "} race: ${what}: ${ROUNDS - bad.length} of ${ROUNDS}`, bad.length ? JSON.stringify(bad[0]).slice(0, 400) : "");
}

for (const [name, row] of Object.entries({ "a file that is done": { status: "ready", cardsExtracted: 1 }, "one that was cut off": { status: "extracting", updatedAt: ago(10) } } as Record<string, Partial<typeof knowledgeFiles.$inferInsert>>)) {
  await rounds(`${AT_ONCE} windows extract ${name} again at once, and it runs once`, async () => {
    const f = await add(row), jobs: (() => Promise<unknown>)[] = [];
    await Promise.all(Array.from({ length: AT_ONCE }, () => press(() => actions.reextract(c.id, form({ fileId: f.id })), jobs)));
    const n = jobs.length;
    await Promise.all(jobs.map((job) => job()));
    const { file, models } = await state(f.id), logged = (await db.select({ input: generations.input }).from(generations).where(eq(generations.orgId, c.id))).filter((g) => (g.input as { fileId?: string }).fileId === f.id).length;
    return (n === 1 && logged === 1 && file.status === "ready" && models.join() === "OLD-1,OLD-2") || { n, logged, status: file.status, models };
  });
}
await rounds("extracting again and adding a column back at once: one of them runs", async () => {
  const f = await add({ status: "ready", cardsExtracted: 2, error: { code: "cards.skipped", params: { columns: ["Cost"] } } }), jobs: (() => Promise<unknown>)[] = [];
  await Promise.all([press(() => actions.reextract(c.id, form({ fileId: f.id })), jobs), press(() => actions.addColumnBack(c.id, form({ fileId: f.id, column: "Cost" })), jobs)]);
  await Promise.all(jobs.map((job) => job()));
  const { file, models } = await state(f.id);
  return (jobs.length === 1 && file.status === "ready" && models.length === 2) || { n: jobs.length, status: file.status, models };
});
await rounds("an old extraction comes back while a new one takes the file and writes: only the new cards stay", async () => {
  const at = ago(10), f = await add({ status: "extracting", updatedAt: at });
  const old: Run = { file: { ...f, updatedAt: at }, kept: [] };
  await db.update(knowledgeFiles).set({ pages: table("NEW-1") }).where(eq(knowledgeFiles.id, f.id));
  await Promise.all([soon(25).then(() => extractCardsForFile(old)), soon().then(() => takeFile(c.id, f.id, "again")).then((run) => run && extractCardsForFile(run))]);
  const { file, models } = await state(f.id);
  return (file.status === "ready" && file.cardsExtracted === 1 && models.join() === "NEW-1") || { status: file.status, n: file.cardsExtracted, models };
});
// a pause after its cards are deleted and before the file is, for the extraction to end in
await db.execute(sql.raw("create or replace function race_pause() returns trigger language plpgsql as $$ begin perform pg_sleep(0.02); return null; end $$"));
await db.execute(sql.raw("create or replace trigger race_delete before delete on knowledge_files for each statement execute function race_pause()"));
await rounds("a file is deleted while its extraction writes: no cards are left", async () => {
  const f = await add({ pages: table(`GONE-${Math.random()}`) }), model = f.pages[0].text.match(/A2=(\S+)/)![1];
  const run = (await takeFile(c.id, f.id, "first"))!;
  await Promise.all([soon(40).then(() => extractCardsForFile(run)), soon().then(() => press(() => actions.deleteFile(c.id, form({ fileId: f.id })), []))]);
  const left = (await db.select().from(productCards).where(eq(productCards.model, model))).length;
  return left === 0 || { left };
});
await db.execute(sql.raw("drop trigger race_delete on knowledge_files"));
console.log(wrong ? `${wrong} kinds of race went wrong` : "all races as they should be");
process.exit(wrong ? 1 : 0);
