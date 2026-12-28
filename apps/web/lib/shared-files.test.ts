// Files that several projects share, at the moment one of them goes. One connection here, so nobody can wait for anybody:
// that every deletion locks them in one order is what these can see. Two deletions at once were tried on a real Postgres
// by hand, for the PR that added this.
import { call, project, who } from "./test-turns";
import test from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, withTransaction } from "./db";
import { deckMessages, decks, deckSources, generations, knowledgeFiles } from "./db/schema";
import { GENERATION_START } from "./connector/limits";

const file = async (id: string) => (await db.insert(knowledgeFiles).values({ id, orgId: who().org.id, name: `${id}.txt`, kind: "text", storageKey: `k/${id}`, purpose: "report", uploadedBy: who().user.id }).returning())[0].id;

test("files are locked in the order of their ids, however the caller lists them", async () => {
  const { dropUnused } = await import("./slides/delete");
  const ids = await Promise.all(["b", "d", "a", "c"].map(file));
  const back = new Error("undo");
  for (const given of [ids, [...ids].reverse(), ["c", "a", "d", "b"]]) {
    let keys: string[] = [];
    await withTransaction(async (tx) => { keys = await dropUnused(tx, given); throw back; }).catch((e) => { if (e !== back) throw e; });
    assert.deepEqual(keys, ["k/a", "k/b", "k/c", "k/d"]);
  }
});

test("Claude takes files up in the order of their ids too, and the request keeps the order they were given in", async () => {
  const [c, a, b] = await Promise.all(["up-c", "up-a", "up-b"].map(file));
  const given = [c, a, b];
  const { id } = await call("generate_page", { user_agreed: true, instruction: "做一份报价", kind: "slides", file_ids: given }) as { id: string };
  // each link locks its file as it is written, so the order of the rows is the order of the locks
  const linked = await db.select({ id: deckSources.fileId }).from(deckSources).where(eq(deckSources.deckId, id)).orderBy(sql`ctid`);
  assert.deepEqual(linked.map((l) => l.id), [a, b, c]);
  const [message] = await db.select().from(deckMessages).where(and(eq(deckMessages.deckId, id), eq(deckMessages.role, "user")));
  assert.deepEqual(message.attachments, given);
  const [start] = await db.select().from(generations).where(and(eq(generations.deckId, id), sql`${generations.input}->>'stage' = ${GENERATION_START}`));
  assert.deepEqual((start.input as { fileIds: string[] }).fileIds, given);
});

const refused = (args: object) => call("generate_page", { user_agreed: true, ...args }).then(() => assert.fail("it was made"), (e: Error) => e.message);
/** Runs `first` after startGeneration looked at its files and before it writes. */
function between(first: () => Promise<unknown>) {
  const real = db.transaction;
  Object.assign(db, { transaction: async (...args: unknown[]) => { Object.assign(db, { transaction: real }); await first(); return (real as (...a: unknown[]) => unknown).apply(db, args); } });
}

for (const kind of ["slides", "page"] as const) test(`${kind}: Claude starts a page from a file that is deleted in that moment, and is told which file is gone`, async () => {
  const [kept, gone] = [await file(`kept-${kind}`), await file(`gone-${kind}`)];
  await project("slides", kept);
  const before = (await db.select().from(decks)).length;
  between(() => db.delete(knowledgeFiles).where(eq(knowledgeFiles.id, gone)));
  const said = await refused({ instruction: "做一份报价", kind, file_ids: [kept, gone] });
  assert.equal(said, await refused({ instruction: "做一份报价", kind, file_ids: [kept, gone] }), "the same words as for a file that was gone before");
  assert.match(said, new RegExp(`^No uploaded file with id gone-${kind} among your uploads\\.`));
  assert.equal((await db.select().from(decks)).length, before);
  assert.equal((await db.select().from(knowledgeFiles).where(inArray(knowledgeFiles.id, [kept]))).length, 1);
});

for (const [what, code, constraint] of [["another foreign key", "23503", "deck_messages_user_id_users_id_fk"], ["another kind of refusal on the same constraint", "23514", "deck_sources_file_id_knowledge_files_id_fk"]]) test(`${what} is still an internal error`, async () => {
  const id = await file(`f-${code}`);
  await db.execute(sql.raw(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'no' using errcode = '${code}', constraint = '${constraint}'; end $$; `));
  await db.execute(sql.raw("create trigger refuse before insert on deck_sources for each row execute function refuse()"));
  const print = console.error;
  console.error = () => {};
  try {
    assert.match(await refused({ instruction: "做一份报价", file_ids: [id] }), /internal error/);
  } finally {
    console.error = print;
    await db.execute(sql.raw("drop trigger refuse on deck_sources"));
    await db.execute(sql.raw("drop function refuse()"));
  }
});

test("only this foreign key is recognised, also inside the error a query is wrapped in", async () => {
  const { pointsNowhere } = await import("./errors");
  const ours = "deck_sources_file_id_knowledge_files_id_fk";
  const wrapped = (code: string, constraint?: string) => new Error("Failed query", { cause: Object.assign(new Error("no"), { severity: "ERROR", code, constraint }) });
  assert.equal(pointsNowhere(wrapped("23503", ours), ours), true);
  for (const e of [wrapped("23503", "deck_messages_user_id_users_id_fk"), wrapped("23503"), wrapped("23505", ours), new Error(ours), null]) assert.equal(pointsNowhere(e, ours), false);
});
