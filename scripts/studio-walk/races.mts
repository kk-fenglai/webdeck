// Temporary: projects that share files, deleted or started in the same instant, through the site's own code on a real
// Postgres. Usage: races.mts [tree] [rounds]; another tree shows what its code does.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type * as Db from "../../apps/web/lib/db/index";
import type * as Schema from "../../apps/web/lib/db/schema";
import type * as Delete from "../../apps/web/lib/slides/delete";
import type * as Remove from "../../apps/web/lib/slides/remove-file";
import type * as Protocol from "../../apps/web/lib/connector/protocol";

const tree = process.argv[2] ?? process.cwd(), ROUNDS = Number(process.argv[3] ?? 40);
const load = <T,>(file: string) => import(pathToFileURL(`${tree}/apps/web/${file}`).href) as Promise<T>;
const web = createRequire(`${tree}/apps/web/package.json`);
const { db } = await load<typeof Db>("lib/db/index.ts");
const { deckMessages, decks, deckSources, knowledgeFiles, members, orgs, users } = await load<typeof Schema>("lib/db/schema.ts");
const { deleteSpaceDeck } = await load<typeof Delete>("lib/slides/delete.ts");
const { removeFile } = await load<typeof Remove>("lib/slides/remove-file.ts");
const { answer } = await load<typeof Protocol>("lib/connector/protocol.ts");
const { and, eq, inArray } = web("drizzle-orm");
const { Client } = web("pg");
await web("drizzle-orm/node-postgres/migrator").migrate(db, { migrationsFolder: `${tree}/apps/web/drizzle` });

/** Two pairs and one of three, made to wait and let loose, each with one or two checks; no other failure; and two about counting deadlocks. */
const EXPECTED = 12;
let ran = 0, passed = 0;
const report = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} postgres: ${what}`, ok ? "" : String(more).slice(0, 900)); };
const say = (x: unknown) => JSON.stringify(x);
const until = async (ok: () => Promise<boolean>, ms: number) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await ok()) return true; await new Promise((r) => setTimeout(r, 4)); } return false; };

const connect = async () => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); return c; };
const [gate, watch, third] = [await connect(), await connect(), await connect()];
const number = async (sql: string) => Number((await watch.query(sql)).rows[0].n);
const waiting = (n: number) => until(async () => await number("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'") >= n, 3_000);
const deadlocks = () => number("select deadlocks as n from pg_stat_database where datname = current_database()");
const before = await deadlocks();

const logged: string[] = [], print = console.error;
console.error = (...words: unknown[]) => { logged.push(words.map(String).join(" ")); };

const tag = crypto.randomUUID();
const [ann] = await db.insert(users).values({ email: `${tag}@example.com` }).returning();
const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: tag }).returning();
const [member] = await db.insert(members).values({ orgId: org.id, userId: ann.id, role: "admin" }).returning();

/** Files in the order of their ids. */
const files = async () => {
  const rows = await db.insert(knowledgeFiles).values(["a", "b", "c", "d", "e"].map((name) => ({ orgId: org.id, name: `${name}.txt`, kind: "text" as const, purpose: "report" as const, uploadedBy: ann.id, pages: [{ page: 1, text: "交期 45 天" }], pageCount: 1 }))).returning();
  return rows.map((r) => r.id).sort();
};
const project = async (kind: "slides" | "page", ids: string[]) => {
  const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: ann.id, kind, title: "报价", lang: "zh-CN" }).returning();
  for (const fileId of ids) await db.insert(deckSources).values({ deckId: deck.id, fileId });
  return deck.id;
};
const there = async (ids: string[]) => (await db.select({ id: knowledgeFiles.id }).from(knowledgeFiles).where(inArray(knowledgeFiles.id, ids))).length;
const projects = async () => (await db.select({ id: decks.id }).from(decks).where(eq(decks.orgId, org.id))).map((d) => d.id);
/** Claude starts a page from uploads, by the tool it has for that; writing it is left out. */
const start = async (kind: "slides" | "page", ids: string[]) => {
  // a token of its own each time: one token may start 20 pages an hour
  const caller = { org, member, user: { id: ann.id, email: ann.email!, name: ann.name }, tokenId: crypto.randomUUID() };
  const said = await answer({ id: 1, method: "tools/call", params: { name: "generate_page", arguments: { instruction: "做一份报价", kind, file_ids: ids } } }, caller, () => {}) as { result: { isError?: boolean; content: { text: string }[] } };
  const { text } = said.result.content[0];
  return said.result.isError ? { refused: text } : { id: (JSON.parse(text) as { id: string }).id };
};

type Settled<T> = { value: T } | { thrown: string };
const code = (e: unknown): string => (e as { code?: string })?.code ?? ((e as Error)?.cause ? code((e as Error).cause) : String(e).slice(0, 200));
const settle = <T,>(run: Promise<T>): Promise<Settled<T>> => run.then((value) => ({ value }), (e: unknown) => ({ thrown: code(e) }));

const ORDERS: Record<number, number[][]> = { 2: [[0, 1], [1, 0]], 3: [[0, 1, 2], [2, 1, 0], [1, 0, 2], [2, 0, 1], [0, 2, 1], [1, 2, 0]] };
type Together = <T extends unknown[]>(middle: string, ...acts: { [K in keyof T]: () => Promise<T[K]> }) => Promise<{ [K in keyof T]: Settled<T[K]> }>;
/**
 * Runs `round` with the middle file held by another connection until all of them wait, so that two that lock in opposite
 * orders each have a file the other needs; then without that and a few milliseconds apart.
 */
async function repeat(title: string, outcomes: string[], round: (together: Together, i: number) => Promise<string>) {
  for (const met of [true, false]) {
    const seen: Record<string, number> = {};
    let waited = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const together = async (middle: string, ...acts: (() => Promise<unknown>)[]) => {
        const orders = ORDERS[acts.length], order = orders[i % orders.length], runs: Promise<Settled<unknown>>[] = [];
        if (met) {
          await gate.query("begin");
          await gate.query("select id from knowledge_files where id = $1 for update", [middle]);
        }
        let all = true;
        for (const [n, act] of order.entries()) {
          runs[act] = settle(acts[act]());
          if (met) all = await waiting(n + 1) && all;
          else await new Promise((r) => setTimeout(r, Math.floor(i / orders.length) % 8));
        }
        if (met) { if (all) waited++; await gate.query("commit"); }
        return Promise.all(runs);
      };
      const outcome = await round(together as Together, i);
      seen[outcome] = (seen[outcome] ?? 0) + 1;
    }
    const how = `${title}, ${met ? "made to wait for each other" : "let loose"}`;
    console.log(`     ${how}: ${say(seen)}`);
    report(`${how}: ${ROUNDS} of ${ROUNDS} rounds end as they may`, outcomes.reduce((n, o) => n + (seen[o] ?? 0), 0) === ROUNDS, say(seen));
    if (met) report(`${how}: all were waiting in ${ROUNDS} rounds`, waited === ROUNDS, waited);
  }
}

const GONE = "both projects are gone, and their files";
await repeat("two projects that share files are deleted", [GONE], async (together, i) => {
  const ids = await files(), one = await project("slides", ids), two = await project(i % 4 < 2 ? "slides" : "page", [...ids].reverse());
  const [a, b] = await together(ids[2], () => deleteSpaceDeck(org.id, one), () => deleteSpaceDeck(org.id, two));
  const left = (await projects()).filter((d) => d === one || d === two).length;
  return "value" in a && "value" in b && !left && !(await there(ids)) ? GONE : say([a, b, left, await there(ids)]);
});

const TAKEN = "the new page has the files, in the order Claude gave", REFUSED = "the files are gone, Claude is told which, and no page was made";
await repeat("a project is deleted while Claude starts a page from its files", [TAKEN, REFUSED], async (together, i) => {
  const ids = await files(), given = [...ids].reverse(), id = await project("slides", ids), all = new Set(await projects());
  const [a, b] = await together(ids[2], () => deleteSpaceDeck(org.id, id), () => start(i % 4 < 2 ? "slides" : "page", given));
  const now = await projects(), made = now.filter((d) => !all.has(d));
  if ("value" in a && "value" in b && !now.includes(id)) {
    const { value: said } = b;
    if (said.id && await there(ids) === ids.length && made.length === 1) {
      const linked = await db.select().from(deckSources).where(eq(deckSources.deckId, said.id));
      const [message] = await db.select().from(deckMessages).where(and(eq(deckMessages.deckId, said.id), eq(deckMessages.role, "user")));
      if (linked.length === ids.length && say(message.attachments) === say(given)) return TAKEN;
    }
    if (said.refused?.startsWith("No uploaded file with id ") && ids.every((f) => said.refused!.includes(f)) && !(await there(ids)) && !made.length) return REFUSED;
  }
  return say([a, b, await there(ids), made.length]).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "ID");
});

const KEPT = "the new page has the files, and the source is out of its project";
const NONE = "the source is out, then all files are gone, Claude is told which, and no page was made";
const ASKED = "the project is gone first: its other files too, Claude is told which, and removing the source asks again, as it would now delete it";
await repeat("a source is removed from one project while another with its files is deleted and Claude starts a page from them", [KEPT, NONE, ASKED], async (together, i) => {
  const ids = await files(), middle = ids[2], given = [...ids].reverse();
  const id = await project("slides", ids), other = await project(i % 4 < 2 ? "slides" : "page", [middle]), all = new Set(await projects());
  // the person was told that the file stays, as the other project uses it
  const [a, b, c] = await together(middle, () => removeFile(other, middle, false), () => deleteSpaceDeck(org.id, id), () => start("slides", given));
  const now = await projects(), made = now.filter((d) => !all.has(d)), linked = (await db.select().from(deckSources).where(eq(deckSources.deckId, other))).length, left = await there(ids);
  if ("value" in a && "value" in b && "value" in c && !now.includes(id)) {
    const removed = say(a.value), said = c.value, told = (gone: string[]) => said.refused?.startsWith("No uploaded file with id ") && ids.every((f) => said.refused!.includes(f) === gone.includes(f)) && !made.length;
    const out = removed.includes('"deleted":false') && !linked, asks = removed === '{"deletes":true}' && linked === 1;
    if (out && said.id && made.length === 1 && left === ids.length && (await db.select().from(deckSources).where(eq(deckSources.deckId, said.id))).length === ids.length) return KEPT;
    if (out && told(ids) && !left) return NONE;
    if (asks && told(ids.filter((f) => f !== middle)) && left === 1 && await there([middle]) === 1) return ASKED;
  }
  return say([a, b, c, linked, left, made.length]).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "ID");
});
console.error = print;
const states = [...new Set(logged.map((l) => l.match(/"sqlstate":"(\w+)"/)?.[1] ?? l.slice(0, 200)))];
report("the site logged no failure", logged.length === 0, say(states));

// a connection hands in its counts within a second or so
await new Promise((r) => setTimeout(r, 3_000));
const during = await deadlocks() - before;
console.log(`     ${(await watch.query("select version()")).rows[0].version}; ${during} deadlocks counted by the database`);
report("no deadlock in all of this", during === 0, during);
await gate.query("create table two (id int primary key)");
await gate.query("insert into two values (1), (2)");
for (const [c, id] of [[gate, 1], [third, 2]] as const) { await c.query("begin"); await c.query("select 1 from two where id = $1 for update", [id]); }
const ends = await Promise.allSettled([gate.query("select 1 from two where id = 2 for update"), third.query("select 1 from two where id = 1 for update")]);
await Promise.all([gate.query("rollback"), third.query("rollback")]);
report("a deadlock made on purpose is counted, so none means none", ends.filter((e) => e.status === "rejected").length === 1 && await until(async () => await deadlocks() - before === during + 1, 12_000), await deadlocks() - before);
await gate.query("drop table two");
console.log(`checks (postgres): expected ${EXPECTED}, ran ${ran}, passed ${passed}`);
process.exit(ran === EXPECTED && passed === EXPECTED ? 0 : 1);
