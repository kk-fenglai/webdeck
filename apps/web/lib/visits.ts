// Records what a reader's page reports about its visit. The routes decide who may report; everything in a beacon is the
// reader's own word, so none of it says which visit it is about or who the reader is.
import { after } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { clientIp, viaProxy } from "@/lib/client-ip";
import { rateLimit } from "@/lib/connector/limits";
import { db, withTransaction, type Db, type Tx } from "@/lib/db";
import { events, visitors, visits } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { notifyVisit } from "@/lib/notify";
import { deviceFromUA } from "@/lib/ua";

type Ev = { t: string; ts: number; s?: number; d?: number; sc?: number; a?: string; h?: string; ref?: string };
export type Beacon = { v?: number; vid: string; src?: string; lang?: string; dl?: string; mode?: string; ev: Ev[] };

const NOTIFY_CLICKS = new Set(["whatsapp", "quote_form", "book_call", "pdf", "email", "tel"]);

/** A page sends about 15 beacons a minute at most, and one more for each click and each time it is hidden. */
const perVisit = rateLimit(60, 60_000);
/** New visits to one link from one address. An office shares an address, so this is far above a room full of readers. */
const perSource = rateLimit(200, 10 * 60_000);

/** The beacon in a request body, or null. */
export function readBeacon(text: string): (Beacon & Record<string, unknown>) | null {
  let b;
  try { b = JSON.parse(text); } catch { return null; }
  return b && typeof b.vid === "string" && b.vid && Array.isArray(b.ev) ? b : null;
}

const visitOf = async (exec: Db | Tx, id: string) =>
  (await exec.select({ publicationId: visits.publicationId, visitorId: visits.visitorId, vid: visitors.vid }).from(visits).innerJoin(visitors, eq(visitors.id, visits.visitorId)).where(eq(visits.id, id)).limit(1))[0];

/**
 * Adds a beacon to visit `id` of a link, and returns the status to answer with. `reader` is who the server knows is
 * reading; without it only a visit that is there already is added to. A visit belongs to one link and one device.
 */
export async function recordBeacon(publicationId: string, id: string, body: Beacon, h: Headers, reader: { email: string | null } | null): Promise<200 | 403 | 429> {
  if (!perVisit(id).ok) return 429;
  const vid = body.vid.slice(0, 64);
  // the host in front would name the place of our proxy, and only visitors in mainland China are sent there
  const proxied = viaProxy(h);
  const country = proxied ? "CN" : h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry") ?? null;
  const city = !proxied && h.get("x-vercel-ip-city") ? decodeURIComponent(h.get("x-vercel-ip-city")!) : null;
  const ua = h.get("user-agent");
  const device = deviceFromUA(ua);
  const now = new Date();
  const seen = { lastSeenAt: now, ...(reader?.email ? { email: reader.email.slice(0, 200) } : {}), ...(country ? { country, city } : {}) };

  let visit = await visitOf(db, id);
  let opened: "first_open" | "repeat_open" | undefined;
  if (!visit) {
    if (!reader) return 403;
    const ip = clientIp(h);
    if (ip && !perSource(`${publicationId} ${ip}`).ok) return 429;
    ({ visit, opened } = await withTransaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"visit:" + id}))`);
      const there = await visitOf(tx, id);
      if (there) return { visit: there, opened };
      const [visitor] = await tx.insert(visitors).values({
        publicationId, vid, country, city, device, ua: ua?.slice(0, 300), lang: body.lang?.slice(0, 16), visits: 1, firstSeenAt: now, ...seen,
      }).onConflictDoUpdate({ target: [visitors.publicationId, visitors.vid], set: { ...seen, visits: sql`${visitors.visits} + 1` } }).returning();
      await tx.insert(visits).values({
        id, visitorId: visitor.id, publicationId, version: body.v ?? null, source: body.src?.slice(0, 16), lang: body.lang?.slice(0, 16), deckLang: body.dl?.slice(0, 16), mode: body.mode?.slice(0, 16), country, city, device, startedAt: now, lastSeenAt: now,
      });
      return { visit: { publicationId, visitorId: visitor.id, vid }, opened: visitor.visits <= 1 ? "first_open" as const : "repeat_open" as const };
    }));
  }
  if (visit.publicationId !== publicationId || visit.vid !== vid) return 403;
  const { visitorId } = visit;
  if (!opened) await db.update(visitors).set(seen).where(eq(visitors.id, visitorId));

  // a button is worth one alert in a visit, however often it is pressed
  let clicked = [...new Set(body.ev.flatMap((e) => (e.t === "click" && e.a && NOTIFY_CLICKS.has(e.a) ? [e.a] : [])))];
  if (clicked.length) {
    const action = sql<string>`${events.payload}->>'a'`;
    const earlier = await db.select({ action }).from(events).where(and(eq(events.visitId, id), eq(events.type, "click"), inArray(action, clicked)));
    clicked = clicked.filter((a) => !earlier.some((e) => e.action === a));
  }

  const rows = body.ev.slice(0, 200).map((e) => ({
    visitId: id, publicationId, type: String(e.t).slice(0, 16),
    slide: typeof e.s === "number" ? e.s : null, dwellMs: typeof e.d === "number" ? Math.max(0, Math.min(e.d, 6 * 3600_000)) : null,
    payload: e.a || e.h || e.ref || e.sc != null ? { a: e.a, h: e.h, ref: e.ref, sc: e.sc } : null,
    ts: new Date(Number.isFinite(e.ts) ? e.ts : Date.now()),
  }));
  if (rows.length) await db.insert(events).values(rows);
  const dwell = rows.filter((r) => r.type === "leave").reduce((a, r) => a + (r.dwellMs ?? 0), 0);
  const maxScroll = Math.max(0, ...body.ev.map((e) => e.sc ?? 0));
  await db.update(visits).set({
    lastSeenAt: now,
    totalDwellMs: sql`${visits.totalDwellMs} + ${dwell}`,
    maxScroll: sql`greatest(${visits.maxScroll}, ${maxScroll})`,
  }).where(and(eq(visits.id, id), eq(visits.publicationId, publicationId)));

  // alerts, off the request path
  const alert = { publicationId, visitId: id, visitorId };
  if (opened || clicked.length) {
    after(async () => {
      try {
        if (opened) await notifyVisit({ ...alert, kind: opened });
        for (const action of clicked) await notifyVisit({ ...alert, kind: "click", action });
      } catch (e) { logFailure("notify", e, { publication: publicationId }); }
    });
  }
  return 200;
}
