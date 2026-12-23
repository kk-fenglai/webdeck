// Temporary: files removed, taken up and deleted in the same instant, through the site's own routes and actions. For PR 65.
import { actAs } from "../../apps/web/lib/test-session";
import { eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "../../apps/web/lib/db/index";
import { blobs, decks, deckSources, knowledgeFiles, members, orgs, users } from "../../apps/web/lib/db/schema";
import { DELETE } from "../../apps/web/app/api/slides/[id]/files/route";
import { deleteReport } from "../../apps/web/app/(admin)/slides/actions";
import { deletePage } from "../../apps/web/app/(admin)/pages/actions";
import { answer } from "../../apps/web/lib/connector/protocol";

/** Keeps a row locked on a connection of its own while both of a pair start, so that they really wait for each other. */
export type Gate = {
  hold: (table: "decks" | "knowledge_files", id: string) => Promise<void>;
  /** Resolves to whether this many connections came to wait for a lock. */
  waiting: (n: number) => Promise<boolean>;
  open: () => Promise<void>;
};
type Report = (what: string, ok: boolean, more?: unknown) => void;
type Told = { status: number; deletes?: boolean; deleted?: boolean; error?: unknown };

/** Checks a run with a gate reports; without one those about waiting are left out. */
export const RACE_CHECKS = 19;

export async function races(report: Report, gate: Gate | null, ROUNDS = 40): Promise<void> {
  /** What the site logged as failed, by the state the database gave. */
  const logged: string[] = [];
  const print = console.error;
  console.error = (...words: unknown[]) => { logged.push(words.map(String).join(" ")); };
  const states = () => logged.map((l) => l.match(/"sqlstate":"(\w+)"/)?.[1] ?? l.slice(0, 200));

  const [ann, bob] = await db.insert(users).values([{ email: "ann@example.com" }, { email: "bob@example.com" }]).returning();
  const [org] = await db.insert(orgs).values({ name: "Kaiyue", slug: "races" }).returning();
  const [member] = await db.insert(members).values([{ orgId: org.id, userId: ann.id, role: "admin" }, { orgId: org.id, userId: bob.id, role: "admin" }]).returning();

  const upload = async (purpose: "report" | "knowledge" = "report") => {
    const key = `${org.id}/${crypto.randomUUID()}/a.txt`, text = "交期 45 天";
    await db.insert(blobs).values({ key, data: Buffer.from(text).toString("base64"), size: Buffer.byteLength(text) });
    const [row] = await db.insert(knowledgeFiles).values({ orgId: org.id, name: "a.txt", kind: "text", storageKey: key, purpose, uploadedBy: ann.id, pages: [{ page: 1, text }], pageCount: 1 }).returning();
    return { id: row.id, key };
  };
  type File = Awaited<ReturnType<typeof upload>>;
  const project = async (kind: "slides" | "page", ...files: File[]) => {
    const [deck] = await db.insert(decks).values({ orgId: org.id, ownerId: ann.id, kind, title: "报价", lang: "zh-CN" }).returning();
    if (files.length) await db.insert(deckSources).values(files.map((f) => ({ deckId: deck.id, fileId: f.id })));
    return deck.id;
  };
  /** "kept": the row and what is stored under it are both there. "gone": neither is. */
  const fate = async (f: File) => {
    const row = (await db.select({ id: knowledgeFiles.id }).from(knowledgeFiles).where(eq(knowledgeFiles.id, f.id))).length;
    const blob = (await db.select({ key: blobs.key }).from(blobs).where(eq(blobs.key, f.key))).length;
    return row && blob ? "kept" : row || blob ? `half (row ${row}, stored ${blob})` : "gone";
  };
  const has = async (deckId: string, f: File) => (await db.select().from(deckSources).where(eq(deckSources.deckId, deckId))).some((s) => s.fileId === f.id);
  const exists = async (deckId: string) => (await db.select({ id: decks.id }).from(decks).where(eq(decks.id, deckId))).length === 1;

  const remove = async (as: string, deckId: string, f: File, deletes?: boolean): Promise<Told> => {
    const { value } = await actAs(as, async () => {
      const res = await DELETE(new NextRequest("http://localhost:3000/api", { method: "DELETE", body: JSON.stringify({ fileId: f.id, deletes }) }), { params: Promise.resolve({ id: deckId }) });
      return { status: res.status, ...(await res.json()) as object };
    });
    return value!;
  };
  const deleteProject = (as: string, kind: "slides" | "page", deckId: string) => actAs(as, () => (kind === "slides" ? deleteReport(deckId) : deletePage(deckId)));

  const tool = async (name: string, args: object) => {
    const later: (() => Promise<void>)[] = [];
    // a token of its own each time: one token may start 20 pages an hour
    const caller = { org, member, user: { id: ann.id, email: ann.email!, name: ann.name }, tokenId: crypto.randomUUID() };
    const said = await answer({ id: 1, method: "tools/call", params: { name, arguments: args } }, caller, (work) => { later.push(work); }) as { result: { isError?: boolean; content: { text: string }[] } };
    return { refused: !!said.result.isError, text: said.result.content[0].text, later };
  };
  /** The one way the site has to put a file it already keeps into another project. */
  const takeUp = async (f: File) => {
    const { refused, text, later } = await tool("generate_page", { title: "交期", instruction: "把交期写成一页", kind: "slides", file_ids: [f.id] });
    return refused ? { refused: text } : { id: (JSON.parse(text) as { id: string }).id, later };
  };

  type Settled<T> = { value: T } | { thrown: string };
  const settle = <T,>(run: Promise<T>): Promise<Settled<T>> => run.then((value) => ({ value }), (e: unknown) => ({ thrown: String((e as { cause?: { code?: string } }).cause?.code ?? e).slice(0, 200) }));

  /** Runs `round` with a gate that makes the pair meet, then without one and a few milliseconds apart. Says how it went, by outcome. */
  async function repeat(title: string, outcomes: string[], round: (pair: <A, B>(row: ["decks" | "knowledge_files", string], a: () => Promise<A>, b: () => Promise<B>) => Promise<[Settled<A>, Settled<B>]>) => Promise<string>) {
    for (const met of gate ? [true, false] : [false]) {
      const seen: Record<string, number> = {};
      let waited = 0;
      for (let i = 0; i < ROUNDS; i++) {
        const outcome = await round(async (row, a, b) => {
          const aFirst = i % 2 === 0;
          let ra, rb;
          if (met) {
            await gate!.hold(...row);
            if (aFirst) ra = settle(a()); else rb = settle(b());
            const one = await gate!.waiting(1);
            if (aFirst) rb = settle(b()); else ra = settle(a());
            if (await gate!.waiting(2) && one) waited++;
            await gate!.open();
          } else {
            const apart = new Promise((r) => setTimeout(r, (i >> 1) % 10));
            if (aFirst) { ra = settle(a()); await apart; rb = settle(b()); } else { rb = settle(b()); await apart; ra = settle(a()); }
          }
          return Promise.all([ra!, rb!]);
        });
        seen[outcome] = (seen[outcome] ?? 0) + 1;
      }
      const how = met ? `${title}, made to wait for each other` : `${title}, let loose`;
      const right = outcomes.reduce((n, o) => n + (seen[o] ?? 0), 0);
      console.log(`     ${how}: ${JSON.stringify(seen)}`);
      report(`${how}: ${ROUNDS} of ${ROUNDS} rounds end as they may`, right === ROUNDS, JSON.stringify(seen));
      if (!met) continue;
      report(`${how}: both were waiting in ${ROUNDS} rounds`, waited === ROUNDS, waited);
      if (outcomes.length > 1) report(`${how}: it was seen going either way`, outcomes.every((o) => seen[o]), JSON.stringify(seen));
    }
  }
  const say = (x: unknown) => JSON.stringify(x);

  const ONE_SAID = "both removed it, one of them was told that it was deleted, and it is gone";
  await repeat("two people remove the same file", [ONE_SAID], async (pair) => {
    const f = await upload(), id = await project("slides", f);
    const [a, b] = await pair(["decks", id], () => remove(ann.id, id, f, true), () => remove(bob.id, id, f, true));
    const told = [a, b].map((r) => ("value" in r ? `${r.value.status} ${r.value.deleted}` : r.thrown)).sort();
    return say(told) === say(["200 false", "200 true"]) && await fate(f) === "gone" && !(await has(id, f)) ? ONE_SAID : say([a, b, await fate(f)]);
  });

  const TAKEN = "it is in the other project and can be used, and the person is asked again", REMOVED = "it was removed, and the other project was not made";
  const taken: { id: string; later: (() => Promise<void>)[] }[] = [];
  await repeat("one removes a file while Claude puts it in another project", [TAKEN, REMOVED], async (pair) => {
    const f = await upload(), id = await project("page", f), before = new Set((await db.select({ id: decks.id }).from(decks).where(eq(decks.orgId, org.id))).map((d) => d.id));
    const [a, b] = await pair(["knowledge_files", f.id], () => remove(bob.id, id, f, true), () => takeUp(f));
    if ("value" in a && "value" in b) {
      const { value: r } = a, { value: t } = b;
      if (t.id && t.later && r.status === 409 && r.deletes === false && await fate(f) === "kept" && await has(id, f) && await has(t.id, f)) { taken.push({ id: t.id, later: t.later }); return TAKEN; }
      const made = (await db.select({ id: decks.id }).from(decks).where(eq(decks.orgId, org.id))).filter((d) => !before.has(d.id));
      if (t.refused && r.status === 200 && r.deleted && await fate(f) === "gone" && !made.length) return REMOVED;
    }
    return say([a, b, await fate(f)]);
  });
  const refusals = states();
  report("taking up a file that is being deleted is refused by the database for that reason alone", refusals.every((s) => s === "23503"), say([...new Set(refusals)]));
  console.log(`     refused by the foreign key (23503), and told as an internal error: ${refusals.length} times`);
  logged.length = 0;
  await Promise.all(taken.flatMap((t) => t.later.map((work) => work())));
  let usable = 0;
  for (const { id } of taken) {
    const read = JSON.parse((await tool("read_page", { id })).text) as { status: string; sources: { read: boolean }[] };
    if (read.status === "ready" && read.sources.length === 1 && read.sources[0].read) usable++;
    else console.log("     not usable:", say(read).slice(0, 400));
  }
  report(`all ${taken.length} projects that took a file up were then written with it`, taken.length > 0 && usable === taken.length, usable);

  const ALL_GONE = "the project and its own files are gone, and the file shared with another project and the knowledge base file stay", FIRST = `${ALL_GONE}; the removal came first`, AFTER = `${ALL_GONE}; the deletion came first`;
  let turn = 0;
  await repeat("one deletes the project while another removes a file of it", [FIRST, AFTER], async (pair) => {
    const kind = turn++ % 4 < 2 ? "slides" : "page";
    const own = await upload(), second = await upload(), shared = await upload(), known = await upload("knowledge");
    const id = await project(kind, own, second, shared, known), other = await project("page", shared);
    const [a, b] = await pair(["decks", id], () => deleteProject(ann.id, kind, id), () => remove(bob.id, id, own, true));
    const fates = await Promise.all([own, second, shared, known].map(fate));
    const answered = "value" in b && (b.value.status === 200 || b.value.status === 404);
    const left = "value" in a && a.value.to?.pathname === (kind === "slides" ? "/slides" : "/home");
    return left && answered && say(fates) === say(["gone", "gone", "kept", "kept"]) && !(await exists(id)) && await has(other, shared) ? ("value" in b && b.value.deleted ? FIRST : AFTER) : say([a, b, fates]);
  });

  const ONE_ASKED = "one is removed, the other person is asked again, and then it is deleted";
  await repeat("two projects let go of a shared file, both told that it stays", [ONE_ASKED], async (pair) => {
    const f = await upload(), one = await project("slides", f), two = await project("page", f);
    const [a, b] = await pair(["knowledge_files", f.id], () => remove(ann.id, one, f, false), () => remove(bob.id, two, f, false));
    const told = [a, b].map((r) => ("value" in r ? `${r.value.status} ${r.value.deleted ?? r.value.deletes}` : r.thrown));
    if (say([...told].sort()) !== say(["200 false", "409 true"]) || await fate(f) !== "kept") return say([a, b, await fate(f)]);
    const [as, left] = told[0].startsWith("409") ? [ann.id, one] : [bob.id, two];
    if (!(await has(left, f))) return "the one asked again had lost the file already";
    const again = await remove(as, left, f, true);
    return again.status === 200 && again.deleted && await fate(f) === "gone" ? ONE_ASKED : say(again);
  });

  let asked = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const f = await upload(), id = await project("slides", f), first = await remove(ann.id, id, f);
    const up = await takeUp(f), second = await remove(ann.id, id, f, first.deletes);
    if (first.status === 409 && first.deletes === true && up.id && second.status === 409 && second.deletes === false && await has(id, f) && await fate(f) === "kept") asked++;
  }
  report(`agreed to deleting, then taken up by another project: ${ROUNDS} of ${ROUNDS} are asked again and nothing is removed`, asked === ROUNDS, asked);

  let halves = 0;
  const rows = await db.select({ id: knowledgeFiles.id, key: knowledgeFiles.storageKey }).from(knowledgeFiles).where(eq(knowledgeFiles.orgId, org.id));
  const stored = new Set(rows.length ? (await db.select({ key: blobs.key }).from(blobs).where(inArray(blobs.key, rows.map((r) => r.key!)))).map((b) => b.key) : []);
  for (const r of rows) if (!stored.has(r.key!)) halves++;
  report("no file is left in the list without what is stored under it", rows.length > 0 && halves === 0, halves);
  report("the site logged no other failure", logged.length === 0, say(states()));
  console.error = print;
}
