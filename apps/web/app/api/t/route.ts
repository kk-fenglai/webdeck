import { NextRequest, NextResponse, after } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { events, publications, visitors, visits } from "@/lib/db/schema";
import { failureLog } from "@/lib/errors";
import { deviceFromUA } from "@/lib/ua";
import { notifyVisit } from "@/lib/notify";

type Ev = { t: string; ts: number; s?: number; d?: number; sc?: number; a?: string; h?: string; ref?: string };
type Beacon = { slug: string; v?: number; vid: string; sid: string; src?: string; lang?: string; dl?: string; sw?: number; sh?: number; tz?: string; mode?: string; em?: string; ev: Ev[] };

const NOTIFY_CLICKS = new Set(["whatsapp", "quote_form", "book_call", "pdf", "email", "tel"]);

export async function POST(req: NextRequest) {
  let body: Beacon;
  try { body = JSON.parse(await req.text()); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }
  if (!body?.slug || !body.vid || !body.sid || !Array.isArray(body.ev)) return NextResponse.json({ ok: false }, { status: 400 });

  const [pub] = await db.select({ id: publications.id, revokedAt: publications.revokedAt }).from(publications).where(eq(publications.slug, body.slug)).limit(1);
  if (!pub || pub.revokedAt) return NextResponse.json({ ok: false }, { status: 404 });

  const h = req.headers;
  const country = h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry") ?? null;
  const city = h.get("x-vercel-ip-city") ? decodeURIComponent(h.get("x-vercel-ip-city")!) : null;
  const ua = h.get("user-agent");
  const device = deviceFromUA(ua);
  const now = new Date();

  // visitor (device) — upsert
  const [visitor] = await db.insert(visitors).values({
    publicationId: pub.id, vid: body.vid.slice(0, 64), country, city, device, ua: ua?.slice(0, 300), lang: body.lang?.slice(0, 16), email: body.em?.slice(0, 200) ?? null, visits: 0, firstSeenAt: now, lastSeenAt: now,
  }).onConflictDoUpdate({
    target: [visitors.publicationId, visitors.vid],
    set: { lastSeenAt: now, ...(body.em ? { email: body.em.slice(0, 200) } : {}), ...(country ? { country, city } : {}) },
  }).returning();

  // visit (session) — insert once
  const inserted = await db.insert(visits).values({
    id: body.sid.slice(0, 64), visitorId: visitor.id, publicationId: pub.id, version: body.v ?? null, source: body.src?.slice(0, 16), lang: body.lang?.slice(0, 16), deckLang: body.dl?.slice(0, 16), mode: body.mode?.slice(0, 16), country, city, device, startedAt: now, lastSeenAt: now,
  }).onConflictDoNothing().returning();
  const isNewVisit = inserted.length > 0;
  let visitCount = visitor.visits;
  if (isNewVisit) {
    visitCount += 1;
    await db.update(visitors).set({ visits: visitCount }).where(eq(visitors.id, visitor.id));
  }

  // events
  const rows = body.ev.slice(0, 200).map((e) => ({
    visitId: body.sid.slice(0, 64), publicationId: pub.id, type: String(e.t).slice(0, 16),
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
  }).where(and(eq(visits.id, body.sid.slice(0, 64))));

  // alerts, off the request path
  const clicks = body.ev.filter((e) => e.t === "click" && e.a && NOTIFY_CLICKS.has(e.a));
  if (isNewVisit || clicks.length) {
    after(async () => {
      try {
        if (isNewVisit) await notifyVisit({ publicationId: pub.id, visitId: body.sid.slice(0, 64), visitorId: visitor.id, kind: visitCount <= 1 ? "first_open" : "repeat_open" });
        for (const c of clicks) await notifyVisit({ publicationId: pub.id, visitId: body.sid.slice(0, 64), visitorId: visitor.id, kind: "click", action: c.a });
      } catch (e) { console.error("[webdeck notify]", failureLog(e, { publication: pub.id })); }
    });
  }
  return NextResponse.json({ ok: true });
}
