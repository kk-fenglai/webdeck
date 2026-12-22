import "./connector/test-env";
import test from "node:test";
import assert from "node:assert/strict";
import { decks, deckVersions, publications, users, type orgs } from "./db/schema";
import { htmlLang } from "./content-lang";
import { reportEmbed } from "./slides/content";
import { publishDeck, renderDeckHtml, type DbExecutor } from "./publish";

type Row = Record<string, unknown>;

/** One deck's tables in memory: a query gives every row of its table, the newest first, joined to the newest row of the tables it joins. */
function store(seed: [unknown, Row[]][]) {
  const tables = new Map<unknown, Row[]>(seed);
  const rows = (t: unknown) => tables.get(t) ?? tables.set(t, []).get(t)!;
  const query = (get: () => Row[]): unknown => {
    const q: Row = { then: (ok: (r: Row[]) => unknown, no: (e: unknown) => unknown) => Promise.resolve().then(get).then(ok, no) };
    for (const step of ["where", "limit", "orderBy", "returning"]) q[step] = () => q;
    q.innerJoin = (t: unknown) => query(() => get().flatMap((r) => (rows(t).length ? [{ ...r, ...rows(t).at(-1) }] : [])));
    return q;
  };
  const exec = {
    select: () => ({ from: (t: unknown) => query(() => [...rows(t)].reverse()) }),
    insert: (t: unknown) => ({ values: (v: Row) => { const row = { id: `new-${rows(t).length}`, ...v }; rows(t).push(row); return query(() => [row]); } }),
    update: (t: unknown) => ({ set: (v: Row) => { for (const r of rows(t)) Object.assign(r, v); return query(() => rows(t)); } }),
    delete: (t: unknown) => { rows(t).length = 0; return query(() => []); },
  } as unknown as DbExecutor;
  return { exec, rows };
}

const org = { id: "org-1", name: "WarmTrail", brand: {}, settings: {} } as unknown as typeof orgs.$inferSelect;

/** A deck with one published version, written by the server as `lang`; `publish` publishes it again as it is. */
async function published(lang: string, markdown: string) {
  const row = { id: "deck-1", orgId: "org-1", ownerId: "user-1", kind: "slides", title: "Trail500", theme: "vault", lang, markdown, currentVersionId: "v-1", departmentId: null, customerName: null, period: null };
  const deck = row as unknown as typeof decks.$inferSelect;
  const data = { values: {}, charts: {} };
  const html = renderDeckHtml(deck, org, markdown, undefined, data, reportEmbed(deck, null, "Lin", 1, data, new Date("2026-12-01T08:00:00Z")), {}).html;
  const { exec, rows } = store([
    [decks, [row]], [users, [{ id: "user-1", name: "Lin", email: "test@gmail.com" }]],
    [deckVersions, [{ id: "v-1", version: 1, markdown, html, data }]],
    [publications, [{ id: "pub-1", deckId: "deck-1", slug: "abc", versionId: "v-1", version: 1 }]],
  ]);
  const publish = async () => {
    const pub = await publishDeck({ ...deck }, org, "user-1", {}, exec);
    const served = rows(deckVersions).find((v) => v.id === pub.versionId)!;
    return { version: pub.version, versions: rows(deckVersions).length, deckLang: row.lang, pageLang: htmlLang(served.html as string) };
  };
  return publish;
}

const ENGLISH = "# Vacuum bottles for your stores\n\nWe ship to Germany in 45 days.";
const CHINESE = "# Trail500 报价\n\n| Item | Value |\n|---|---|\n| Material | Stainless steel for the body |\n| Lid | PP with a silicone ring for the seal |\n\n以上价格含税，有效期三十天。";

test("publishing an unchanged English deck that was recorded as Chinese makes one new version, in English", async () => {
  const publish = await published("zh-CN", ENGLISH);
  const english = { version: 2, versions: 2, deckLang: "en", pageLang: "en" };
  assert.deepEqual(await publish(), english);
  assert.deepEqual(await publish(), english);
});

test("publishing an unchanged deck whose language is right keeps its version", async () => {
  assert.deepEqual(await (await published("en", ENGLISH))(), { version: 1, versions: 1, deckLang: "en", pageLang: "en" });
  assert.deepEqual(await (await published("zh-CN", CHINESE))(), { version: 1, versions: 1, deckLang: "zh-CN", pageLang: "zh-CN" });
});
