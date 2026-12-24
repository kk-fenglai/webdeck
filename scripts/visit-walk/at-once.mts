// Temporary: what happens at the same moment, through the site's own routes and its own database code, on a PostgreSQL server with several connections.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { run } from "./harness.mts";

const FULL = "一小时内已发了 60 条提醒，后面的暂时不发，过一阵会自动恢复。没发的请到「谁看了」里查看。";
const mails: { subject: string; text: string }[] = [];
const receiver = createServer((req, res) => {
  let text = "";
  req.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => { mails.push(JSON.parse(text)); res.writeHead(200, { "content-type": "application/json" }).end('{"id":"1"}'); });
});
await new Promise<void>((done) => receiver.listen(0, "127.0.0.1", done));
process.env.RESEND_API_KEY = "fake";
process.env.RESEND_BASE_URL = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
process.env.AUTH_SECRET ??= "only-for-this-test";

const { db } = await import("../../apps/web/lib/db/index");
const { notifications, visitors, visits } = await import("../../apps/web/lib/db/schema");
const { company } = await import("./seed.mts");
const page = await import("../../apps/web/app/p/[slug]/route"), visit = await import("../../apps/web/app/p/[slug]/visit/route");
const { Client } = createRequire(new URL("../../apps/web/package.json", import.meta.url))("pg") as typeof import("pg");

let expected = 0, ran = 0, passed = 0;
const check = (what: string, ok: boolean, more: unknown = "") => { ran++; if (ok) passed++; console.log(`${ok ? "ok  " : "FAIL"} at once: ${what}`, ok ? "" : JSON.stringify(more)?.slice(0, 600)); };
const tally = (list: unknown[]) => list.reduce<Record<string, number>>((n, x) => ({ ...n, [String(x)]: (n[String(x)] ?? 0) + 1 }), {});

/** Watches from a connection of its own how many of the site's connections are inside a transaction, and how many wait for a lock. */
const watcher = new Client({ connectionString: process.env.DATABASE_URL });
await watcher.connect();
async function watched<T>(work: () => Promise<T>) {
  const most = { inTransaction: 0, waiting: 0 };
  let over = false;
  const watching = (async () => {
    while (!over) {
      const { rows: [r] } = await watcher.query("select count(*) filter (where xact_start is not null)::int as t, count(*) filter (where wait_event = 'advisory')::int as w from pg_stat_activity where backend_type = 'client backend' and datname = current_database() and pid <> pg_backend_pid()");
      most.inTransaction = Math.max(most.inTransaction, r.t); most.waiting = Math.max(most.waiting, r.w);
    }
  })();
  const result = await work();
  over = true;
  await watching;
  return { result, most };
}

const SITE = "http://localhost:3000";
const openPage = async (slug: string) => {
  const { res } = await run(page.GET, `${SITE}/p/${slug}`, { slug }, { method: "GET", headers: new Headers({ host: "localhost:3000" }) });
  return (await res.text()).match(/"visit":"([^"]+)"/)![1];
};
/** Sends one beacon; resolves to its status when its alerts are done too. */
const send = async (slug: string, token: string, vid: string, ev: object[]) => {
  try {
    const { res, after } = await run(visit.POST, `${SITE}/p/${slug}/visit`, { slug }, { method: "POST", headers: new Headers({ host: "localhost:3000" }), body: JSON.stringify({ token, vid, v: 1, src: "direct", lang: "en", ev: ev.map((e) => ({ ts: Date.now(), ...e })) }) });
    await after;
    return res.status;
  } catch { return "threw"; }
};

const c = await company(`once-${Date.now()}`, "zh");
const recorded = async (id: string) => ({
  visits: await db.select().from(visits).where(eq(visits.publicationId, id)), devices: await db.select().from(visitors).where(eq(visitors.publicationId, id)), alerts: await db.select().from(notifications).where(eq(notifications.publicationId, id)),
});

// At most as many alerts can pass the limit together as there are connections, so three links are each opened by 70.
const busy: { link: Awaited<ReturnType<typeof c.link>>; tokens: string[] }[] = [];
for (let i = 0; i < 3; i++) {
  const link = await c.link("slides", "open", `busy-${i}`), tokens: string[] = [];
  for (let n = 0; n < 70; n++) tokens.push(await openPage(link.slug));
  busy.push({ link, tokens });
}
const RECORD = JSON.stringify([["sent null", 60], ["skipped too-many", 10]]);
expected += 10;
for (const [what, event, words, isIt] of [
  ["openings", { t: "open" }, "首次打开", (k: string) => k !== "click"],
  ["clicks", { t: "click", a: "whatsapp" }, "点击了", (k: string) => k === "click"],
] as const) {
  const seen = [];
  for (const { link, tokens } of busy) {
    mails.length = 0;
    const { result, most } = await watched(() => Promise.all(tokens.map((t, i) => send(link.slug, t, `device-${i}`, [event]))));
    const r = await recorded(link.id);
    seen.push({
      statuses: tally(result), visits: r.visits.length, devices: r.devices.length, most, mails: mails.length, alerts: mails.filter((m) => m.subject.includes(words)).length, last: mails.filter((m) => m.text.includes(FULL)).length,
      record: JSON.stringify(Object.entries(tally(r.alerts.filter((a) => isIt(a.kind)).map((a) => `${a.status} ${a.error}`))).sort()),
    });
  }
  check(`70 ${what}: all are recorded`, seen.every((s) => s.statuses["200"] === 70 && s.visits === 70 && s.devices === 70), seen);
  check(`70 ${what}: exactly 60 alerts are sent`, seen.every((s) => s.alerts === 60 && s.mails === 60), seen.map((s) => [s.alerts, s.mails]));
  check(`70 ${what}: exactly one says that later ones are paused`, seen.every((s) => s.last === 1), seen.map((s) => s.last));
  check(`70 ${what}: the record has 60 sent and 10 over the limit`, seen.every((s) => s.record === RECORD), seen.map((s) => s.record));
  check(`70 ${what}: several connections were in transactions at once`, seen.every((s) => s.most.inTransaction >= 3), seen.map((s) => s.most));
  console.log(`     alerts sent: ${seen.map((s) => s.alerts).join(", ")}; most connections in a transaction at one moment: ${seen.map((s) => s.most.inTransaction).join(", ")}; waiting for the lock: ${seen.map((s) => s.most.waiting).join(", ")}`);
}

expected += 4;
mails.length = 0;
const ROUNDS = 10, same: unknown[] = [], different: unknown[] = [], wrong: unknown[] = [];
let waited = 0;
for (let round = 0; round < ROUNDS; round++) for (const [name, statuses, vid] of [["one device", same, () => "device"], ["many devices", different, (i: number) => `device-${i}`]] as const) {
  const link = await c.link("slides", "open", `${name.replace(" ", "-")}-${round}`), token = await openPage(link.slug);
  const { result, most } = await watched(() => Promise.all(Array.from({ length: 20 }, (_, i) => send(link.slug, token, vid(i), [{ t: "open" }]))));
  waited = Math.max(waited, most.waiting);
  statuses.push(...result);
  const r = await recorded(link.id);
  if (r.visits.length !== 1 || r.devices.length !== 1 || r.devices[0].visits !== 1 || r.alerts.length !== 1) wrong.push([name, r.visits.length, r.devices.map((d) => d.visits), r.alerts.length]);
}
check("one opening reported 20 times at once is one visit, one device and one alert, 20 times over", !wrong.length && mails.length === 2 * ROUNDS, [wrong, mails.length]);
check("one opening: from one device, every report is taken", same.every((s) => s === 200), tally(same));
check("one opening: from many, only the first device's is", JSON.stringify(Object.entries(tally(different)).sort()) === JSON.stringify([["200", ROUNDS], ["403", 19 * ROUNDS]]), tally(different));
check("one opening: reports did wait for one another", waited >= 1, waited);

console.log(`checks (at once): expected ${expected}, ran ${ran}, passed ${passed}`);
process.exit(ran === expected && passed === expected ? 0 : 1);
