import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DeckData } from "@webdeck/deck";
import { senderOf } from "@/lib/author";
import { db } from "@/lib/db";
import { deckActivity, deckCharts, decks, deckValues, deckVersions, departments, members, orgs, publications, users, visits } from "@/lib/db/schema";
import { publishedCompany, publishedTitle } from "@/lib/public-html";
import { reachFor } from "@/lib/slides/permissions";
import { hasUnpublishedChanges } from "@/lib/slides/live";
import type { Membership } from "@/lib/tenant";
import type { ProjectCard } from "@/lib/projects";

/** Every project the user may open, without content: cards are filtered in memory, covers load per card. */
export async function loadProjects(m: Membership): Promise<ProjectCard[]> {
  const rows = await db.select({
    id: decks.id, orgId: decks.orgId, kind: decks.kind, title: decks.title, theme: decks.theme, lang: decks.lang,
    updatedAt: decks.updatedAt, ownerId: decks.ownerId, departmentId: decks.departmentId, visibility: decks.visibility,
    period: decks.period, submittedAt: decks.submittedAt, owner: users.name, ownerEmail: users.email,
    ownerIn: members.id, department: departments.name, pub: publications.id, revokedAt: publications.revokedAt,
  })
    .from(decks).innerJoin(users, eq(users.id, decks.ownerId))
    .leftJoin(members, and(eq(members.userId, decks.ownerId), eq(members.orgId, decks.orgId)))
    .leftJoin(departments, eq(departments.id, decks.departmentId)).leftJoin(publications, eq(publications.deckId, decks.id))
    .where(eq(decks.orgId, m.org.id)).orderBy(desc(decks.updatedAt));
  const reached = await reachFor(m.user.id, m.org.id, rows);
  const visible = rows.filter((r) => reached.has(r.id));
  const ids = visible.map((r) => r.id);
  const activityRows = ids.length
    ? await db.select({ deckId: deckActivity.deckId, lastOpenedAt: deckActivity.lastOpenedAt, lastEditedAt: deckActivity.lastEditedAt })
        .from(deckActivity).where(and(eq(deckActivity.userId, m.user.id), inArray(deckActivity.deckId, ids)))
    : [];
  const activity = new Map(activityRows.map((a) => [a.deckId, a]));
  return visible.map((r): ProjectCard => {
    const act = activity.get(r.id);
    return {
      id: r.id, kind: r.kind, title: r.title, theme: r.theme, lang: r.lang,
      updatedAt: r.updatedAt, lastOpenedAt: act?.lastOpenedAt ?? null, lastEditedAt: act?.lastEditedAt ?? null,
      ownerId: r.ownerId,
      // The team list shows colleagues the address of everyone in it, and of nobody who has left.
      ownerName: r.owner?.trim() || (r.ownerIn && r.ownerEmail) || "", ownerLeft: !r.ownerIn, why: reached.get(r.id)!.why,
      departmentId: r.departmentId, department: r.department, period: r.period, submitted: Boolean(r.submittedAt),
      published: Boolean(r.pub && !r.revokedAt), revoked: Boolean(r.pub && r.revokedAt), opens: 0,
    };
  });
}

/** Fills the open counts and unpublished-changes status of the published projects among the cards about to be shown. */
export async function withOpens(cards: ProjectCard[]): Promise<ProjectCard[]> {
  const published = cards.filter((c) => c.published);
  const ids = published.map((c) => c.id);
  if (ids.length === 0) return cards;
  const slideIds = published.filter((c) => c.kind === "slides").map((c) => c.id);
  const currentVersion = alias(deckVersions, "current_version");
  const [openRows, liveRows, valueRows, chartRows] = await Promise.all([
    db.select({ deckId: publications.deckId, opens: count(visits.id) })
      .from(publications).innerJoin(visits, eq(visits.publicationId, publications.id))
      .where(inArray(publications.deckId, ids)).groupBy(publications.deckId),
    db.select({
      deckId: decks.id, kind: decks.kind, title: decks.title, theme: decks.theme,
      customerName: decks.customerName, currentVersionId: decks.currentVersionId,
      orgName: orgs.name, orgBrand: orgs.brand,
      liveVersionId: publications.versionId,
      liveData: deckVersions.data, liveSlideTitles: deckVersions.slideTitles,
      // Compare markdown/HTML only when needed, and read only the head prefix instead of running regexes over full HTML.
      markdownDiff: sql<boolean>`CASE WHEN ${decks.kind} = 'slides' THEN ${decks.markdown} IS DISTINCT FROM ${deckVersions.markdown} ELSE false END`,
      pageHtmlDiff: sql<boolean>`CASE WHEN ${decks.kind} = 'page' AND ${decks.currentVersionId} IS DISTINCT FROM ${publications.versionId} THEN coalesce(${currentVersion.html}, '') IS DISTINCT FROM ${deckVersions.html} ELSE false END`,
      liveHead: sql<string | null>`CASE
        WHEN ${decks.kind} = 'slides' THEN
          CASE
            WHEN strpos(left(${deckVersions.html}, 8192), '<style>') > 0
              THEN left(${deckVersions.html}, strpos(left(${deckVersions.html}, 8192), '<style>') - 1) || '</head>'
            WHEN strpos(left(${deckVersions.html}, 8192), '</head>') > 0
              THEN left(${deckVersions.html}, strpos(left(${deckVersions.html}, 8192), '</head>') + 6)
            ELSE ${deckVersions.html}
          END
        WHEN ${deckVersions.slideTitles}->>1 IS NULL AND (${deckVersions.slideTitles}->>0) IS DISTINCT FROM ${decks.title} THEN
          substring(${deckVersions.html} from '(?i)<title\\y[^>]*>.*?</title>')
        ELSE NULL
      END`,
    })
      .from(publications)
      .innerJoin(decks, eq(decks.id, publications.deckId))
      .innerJoin(orgs, eq(orgs.id, decks.orgId))
      .innerJoin(deckVersions, eq(deckVersions.id, publications.versionId))
      .leftJoin(currentVersion, and(
        eq(currentVersion.id, decks.currentVersionId),
        eq(decks.kind, "page"),
        sql`${decks.currentVersionId} IS DISTINCT FROM ${publications.versionId}`,
      ))
      .where(inArray(publications.deckId, ids)),
    slideIds.length
      ? db.select({ deckId: deckValues.deckId, key: deckValues.key, data: deckValues.data }).from(deckValues).where(inArray(deckValues.deckId, slideIds))
      : [],
    slideIds.length
      ? db.select({ deckId: deckCharts.deckId, key: deckCharts.key, data: deckCharts.data }).from(deckCharts).where(inArray(deckCharts.deckId, slideIds))
      : [],
  ]);
  const opens = new Map(openRows.map((r) => [r.deckId, Number(r.opens)]));
  const dataByDeck = new Map<string, DeckData>();
  for (const id of slideIds) dataByDeck.set(id, { values: {}, charts: {} });
  for (const r of valueRows) dataByDeck.get(r.deckId)!.values[r.key] = r.data;
  for (const r of chartRows) dataByDeck.get(r.deckId)!.charts[r.key] = r.data;
  const outdated = new Map<string, boolean>();
  for (const r of liveRows) {
    const company = senderOf({ name: r.orgName, brand: r.orgBrand }) ?? "Allpage";
    if (r.kind === "slides") {
      outdated.set(r.deckId, hasUnpublishedChanges(
        { kind: "slides", title: r.title, theme: r.theme, customerName: r.customerName, company, brand: r.orgBrand, markdown: "", data: dataByDeck.get(r.deckId) ?? { values: {}, charts: {} } },
        { versionId: r.liveVersionId, markdown: r.markdownDiff ? "\0" : "", html: r.liveHead ?? "", data: r.liveData },
      ));
    } else {
      const liveTitle = publishedTitle({ kind: "page", html: r.liveHead ?? "", slideTitles: r.liveSlideTitles }, r.title);
      const liveCompany = publishedCompany({ kind: "page", html: "", slideTitles: r.liveSlideTitles }, company);
      outdated.set(r.deckId, hasUnpublishedChanges(
        { kind: "page", title: r.title, html: "", company },
        { versionId: r.liveVersionId, html: r.pageHtmlDiff ? "\0" : "", title: liveTitle, company: liveCompany },
      ));
    }
  }
  return cards.map((c) => (c.published ? { ...c, opens: opens.get(c.id) ?? c.opens, outdated: outdated.get(c.id) ?? false } : c));
}
