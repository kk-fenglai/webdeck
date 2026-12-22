import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, events, notifications, publications, users, visitors, visits } from "@/lib/db/schema";

/**
 * Which open of its device a visit is, counted in the database, so it holds however few visits are loaded. For queries
 * that join other tables: only there does drizzle write the outer columns with their table's name.
 */
export const visitNumber = sql<number>`(select count(*) from ${visits} v where v.publication_id = ${visits.publicationId} and v.visitor_id = ${visits.visitorId} and (v.started_at, v.id) <= (${visits.startedAt}, ${visits.id}))::int`;

export async function deckAnalytics(publicationId: string) {
  const [summary] = await db.select({
    visits: sql<number>`count(*)::int`,
    visitors: sql<number>`count(distinct ${visits.visitorId})::int`,
    avgDwell: sql<number>`coalesce(avg(${visits.totalDwellMs}),0)::int`,
    lastOpened: sql<Date | null>`max(${visits.startedAt})`,
    firstOpened: sql<Date | null>`min(${visits.startedAt})`,
  }).from(visits).where(eq(visits.publicationId, publicationId));

  const perSlide = await db.select({
    slide: events.slide,
    views: sql<number>`count(distinct ${events.visitId})::int`,
    dwell: sql<number>`coalesce(sum(${events.dwellMs}),0)::int`,
    avg: sql<number>`coalesce(avg(${events.dwellMs}),0)::int`,
  }).from(events).where(and(eq(events.publicationId, publicationId), eq(events.type, "leave"))).groupBy(events.slide).orderBy(events.slide);

  const clicks = await db.select({
    action: sql<string>`${events.payload}->>'a'`,
    n: sql<number>`count(*)::int`,
  }).from(events).where(and(eq(events.publicationId, publicationId), eq(events.type, "click"))).groupBy(sql`${events.payload}->>'a'`);

  const recentVisits = await db.select({ visit: visits, visitor: visitors, number: visitNumber }).from(visits).innerJoin(visitors, eq(visitors.id, visits.visitorId))
    .where(eq(visits.publicationId, publicationId)).orderBy(desc(visits.startedAt)).limit(50);

  const visitIds = recentVisits.map((r) => r.visit.id);
  const slideByVisit = visitIds.length ? await db.select({
    visitId: events.visitId, slide: events.slide, dwell: sql<number>`coalesce(sum(${events.dwellMs}),0)::int`,
  }).from(events).where(and(inArray(events.visitId, visitIds), eq(events.type, "leave"))).groupBy(events.visitId, events.slide) : [];

  const visitorList = await db.select().from(visitors).where(eq(visitors.publicationId, publicationId)).orderBy(desc(visitors.lastSeenAt)).limit(100);
  const alerts = await db.select().from(notifications).where(eq(notifications.publicationId, publicationId)).orderBy(desc(notifications.createdAt)).limit(20);

  return { summary, perSlide, clicks, recentVisits, slideByVisit, visitorList, alerts };
}

/** A free page's link is read as one document: opens, total time, and how far down readers scrolled. */
export async function pageAnalytics(publicationId: string) {
  const [summary] = await db.select({
    visits: sql<number>`count(*)::int`,
    totalDwell: sql<number>`coalesce(sum(${visits.totalDwellMs}),0)::bigint`,
    maxScroll: sql<number>`coalesce(max(${visits.maxScroll}),0)::int`,
  }).from(visits).where(eq(visits.publicationId, publicationId));
  const recent = await db.select({ id: visits.id, startedAt: visits.startedAt, dwell: visits.totalDwellMs, scroll: visits.maxScroll, email: visitors.email })
    .from(visits).innerJoin(visitors, eq(visitors.id, visits.visitorId))
    .where(eq(visits.publicationId, publicationId)).orderBy(desc(visits.startedAt)).limit(50);
  return { summary: { ...summary, totalDwell: Number(summary.totalDwell) }, recent };
}

/** Org-wide numbers for the admin dashboard: this week's sent / opened / unopened per rep + a live feed. */
export async function orgDashboard(orgId: string, since: Date) {
  const sent = await db.select({
    ownerId: decks.ownerId, ownerName: users.name, ownerEmail: users.email,
    deckId: decks.id, title: decks.title, customer: decks.customerName, publicationId: publications.id, publishedAt: publications.publishedAt,
    opens: sql<number>`(select count(*) from ${visits} v where v.publication_id = ${publications.id})::int`,
    lastOpened: sql<Date | null>`(select max(v.started_at) from ${visits} v where v.publication_id = ${publications.id})`,
  }).from(publications)
    .innerJoin(decks, eq(decks.id, publications.deckId))
    .innerJoin(users, eq(users.id, decks.ownerId))
    .where(and(eq(publications.orgId, orgId), eq(decks.kind, "slides"), gte(publications.publishedAt, since)))
    .orderBy(desc(publications.publishedAt));

  const byRep = new Map<string, { name: string; sent: number; opened: number; unopened: number }>();
  for (const r of sent) {
    const k = r.ownerId; const cur = byRep.get(k) ?? { name: r.ownerName || r.ownerEmail || "—", sent: 0, opened: 0, unopened: 0 };
    cur.sent++; if (r.opens > 0) cur.opened++; else cur.unopened++; byRep.set(k, cur);
  }

  const feed = await db.select({ visit: visits, visitor: visitors, number: visitNumber, title: decks.title, customer: decks.customerName, deckId: decks.id, owner: users.name })
    .from(visits).innerJoin(publications, eq(publications.id, visits.publicationId)).innerJoin(decks, eq(decks.id, publications.deckId)).innerJoin(users, eq(users.id, decks.ownerId))
    .innerJoin(visitors, eq(visitors.id, visits.visitorId))
    .where(and(eq(publications.orgId, orgId), eq(decks.kind, "slides"))).orderBy(desc(visits.startedAt)).limit(20);

  const [totals] = await db.select({
    decks: sql<number>`count(*)::int`,
    published: sql<number>`count(*) filter (where ${decks.status} = 'published')::int`,
  }).from(decks).where(and(eq(decks.orgId, orgId), eq(decks.kind, "slides")));

  return { sent, byRep: [...byRep.values()].sort((a, b) => b.sent - a.sent), feed, totals };
}

export async function deckListForOrg(orgId: string) {
  return db.select({
    deck: decks, owner: users.name, ownerEmail: users.email, pub: publications,
    opens: sql<number>`(select count(*) from ${visits} v where v.publication_id = ${publications.id})::int`,
    lastOpened: sql<Date | null>`(select max(v.started_at) from ${visits} v where v.publication_id = ${publications.id})`,
  }).from(decks).innerJoin(users, eq(users.id, decks.ownerId)).leftJoin(publications, eq(publications.deckId, decks.id))
    .where(and(eq(decks.orgId, orgId), eq(decks.kind, "slides"))).orderBy(desc(decks.updatedAt));
}
