// Read-only snapshot of every deck for the slides merge: what it holds and who may open or edit it, computed with the
// permission code of the checkout that runs it. Take one before the migration (with the pre-merge code) and one after,
// then compare: the only expected changes are kind (report/proposal -> slides) and visibility of former proposals.
//
//   TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx scripts/slides-snapshot.ts take out.json
//   node --import tsx scripts/slides-snapshot.ts compare before.json after.json
import { readFileSync, writeFileSync } from "node:fs";

type Access = { open: boolean; edit: boolean };
type DeckRow = {
  id: string; orgId: string; kind: string; visibility: string; departmentId: string | null; ownerId: string;
  counts: Record<string, number>;
  publication: { slug: string; revoked: boolean; password: boolean; requireEmail: boolean; expiresAt: string | null; versionId: string; langs: number; visits: number } | null;
  access: Record<string, Access>;
};

const COUNTED = ["deck_versions", "deck_messages", "deck_translations", "deck_sources", "deck_values", "deck_charts", "deck_permissions", "page_images"];

async function take(out: string) {
  const { db } = await import("../apps/web/lib/db");
  const { sql } = await import("drizzle-orm");
  const { levelsFor } = await import("../apps/web/lib/reports/permissions");
  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as { rows?: T[] } | T[];
    return Array.isArray(r) ? r : (r.rows ?? []);
  };

  const decks = await rows<{ id: string; org_id: string; kind: string; visibility: string; department_id: string | null; owner_id: string }>(
    sql`select id, org_id, kind, visibility, department_id, owner_id from decks order by id`);
  const counts = new Map<string, Record<string, number>>();
  for (const table of COUNTED) {
    for (const r of await rows<{ deck_id: string; n: number }>(sql.raw(`select deck_id, count(*)::int as n from ${table} group by deck_id`))) {
      counts.set(r.deck_id, { ...counts.get(r.deck_id), [table]: r.n });
    }
  }
  const pubs = new Map((await rows<{ deck_id: string; slug: string; revoked: boolean; password: boolean; require_email: boolean; expires_at: string | null; version_id: string; langs: number; visits: number }>(sql`
    select p.deck_id, p.slug, p.revoked_at is not null as revoked, p.password_hash is not null as password, p.require_email,
           p.expires_at::text as expires_at, p.version_id,
           (select count(*)::int from publication_langs l where l.publication_id = p.id) as langs,
           (select count(*)::int from visits v where v.publication_id = p.id) as visits
    from publications p`)).map((p) => [p.deck_id, p]));
  const members = await rows<{ user_id: string; org_id: string }>(sql`select user_id, org_id from members`);

  const out_: DeckRow[] = [];
  const byOrg = Map.groupBy(decks, (d) => d.org_id);
  for (const [orgId, list] of byOrg) {
    const permDecks = list.map((d) => ({ id: d.id, orgId, ownerId: d.owner_id, kind: d.kind, departmentId: d.department_id, visibility: d.visibility as "inherit" | "private" | "org" }));
    const access = new Map<string, Record<string, Access>>(list.map((d) => [d.id, {}]));
    for (const m of members.filter((m) => m.org_id === orgId)) {
      const levels = await levelsFor(m.user_id, orgId, permDecks);
      for (const d of list) {
        const level = levels.get(d.id) ?? null;
        // Before the merge any member could open a proposal's studio read-only; only its owner or an admin edited it.
        const open = level !== null || d.kind === "proposal";
        access.get(d.id)![m.user_id] = { open, edit: level === "edit" || level === "manage" };
      }
    }
    for (const d of list) {
      const p = pubs.get(d.id);
      out_.push({
        id: d.id, orgId, kind: d.kind, visibility: d.visibility, departmentId: d.department_id, ownerId: d.owner_id,
        counts: counts.get(d.id) ?? {},
        publication: p ? { slug: p.slug, revoked: p.revoked, password: p.password, requireEmail: p.require_email, expiresAt: p.expires_at, versionId: p.version_id, langs: p.langs, visits: p.visits } : null,
        access: access.get(d.id)!,
      });
    }
  }
  writeFileSync(out, JSON.stringify(out_, null, 1));
  const kinds = Object.entries(Object.groupBy(out_, (d) => d.kind)).map(([k, v]) => `${k}=${v!.length}`).join(" ");
  console.log(`snapshot: ${out_.length} decks (${kinds}), ${members.length} memberships -> ${out}`);
}

function compare(a: string, b: string) {
  const before = new Map((JSON.parse(readFileSync(a, "utf8")) as DeckRow[]).map((d) => [d.id, d]));
  const after = new Map((JSON.parse(readFileSync(b, "utf8")) as DeckRow[]).map((d) => [d.id, d]));
  const diffs: string[] = [];
  for (const [id, x] of before) {
    const y = after.get(id);
    if (!y) { diffs.push(`${id}: missing after`); continue; }
    const expectKind = x.kind === "report" || x.kind === "proposal" ? "slides" : x.kind;
    if (y.kind !== expectKind) diffs.push(`${id}: kind ${x.kind} -> ${y.kind}, expected ${expectKind}`);
    const expectVis = x.kind === "proposal" ? "org" : x.visibility;
    if (y.visibility !== expectVis) diffs.push(`${id}: visibility ${x.visibility} -> ${y.visibility}, expected ${expectVis}`);
    for (const k of ["orgId", "departmentId", "ownerId"] as const) if (x[k] !== y[k]) diffs.push(`${id}: ${k} ${x[k]} -> ${y[k]}`);
    if (JSON.stringify(x.counts) !== JSON.stringify(y.counts)) diffs.push(`${id}: counts ${JSON.stringify(x.counts)} -> ${JSON.stringify(y.counts)}`);
    if (JSON.stringify(x.publication) !== JSON.stringify(y.publication)) diffs.push(`${id}: publication ${JSON.stringify(x.publication)} -> ${JSON.stringify(y.publication)}`);
    for (const user of new Set([...Object.keys(x.access), ...Object.keys(y.access)])) {
      const p = x.access[user], q = y.access[user];
      if (p?.open !== q?.open || p?.edit !== q?.edit) diffs.push(`${id}: user ${user} ${JSON.stringify(p)} -> ${JSON.stringify(q)}`);
    }
  }
  for (const id of after.keys()) if (!before.has(id)) diffs.push(`${id}: new after`);
  for (const d of diffs) console.log(d);
  console.log(`compare: ${before.size} decks before, ${after.size} after, ${diffs.length} differences`);
  process.exit(diffs.length ? 1 : 0);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "take" && args[0]) await take(args[0]);
else if (cmd === "compare" && args.length === 2) compare(args[0], args[1]);
else { console.error("usage: take <out.json> | compare <before.json> <after.json>"); process.exit(2); }
