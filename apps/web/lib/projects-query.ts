import { and, count, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, departments, publications, users, visits } from "@/lib/db/schema";
import { SPACE_KINDS } from "@/lib/kinds";
import { levelsFor } from "@/lib/reports/permissions";
import type { Membership } from "@/lib/tenant";
import type { ProjectCard } from "@/lib/projects";

/** Every project the user may open, without content: cards are filtered in memory, covers load per card. */
export async function loadProjects(m: Membership): Promise<ProjectCard[]> {
  const columns = {
    id: decks.id, orgId: decks.orgId, kind: decks.kind, title: decks.title, theme: decks.theme, lang: decks.lang,
    updatedAt: decks.updatedAt, ownerId: decks.ownerId, departmentId: decks.departmentId, visibility: decks.visibility,
    period: decks.period, submittedAt: decks.submittedAt, owner: users.name, ownerEmail: users.email,
  };
  const [proposals, reports] = await Promise.all([
    db.select({ ...columns, pub: publications.id })
      .from(decks).innerJoin(users, eq(users.id, decks.ownerId)).leftJoin(publications, eq(publications.deckId, decks.id))
      .where(and(eq(decks.orgId, m.org.id), eq(decks.kind, "proposal"))).orderBy(desc(decks.updatedAt)),
    db.select({ ...columns, department: departments.name })
      .from(decks).innerJoin(users, eq(users.id, decks.ownerId)).leftJoin(departments, eq(departments.id, decks.departmentId))
      .where(and(eq(decks.orgId, m.org.id), inArray(decks.kind, [...SPACE_KINDS]))).orderBy(desc(decks.updatedAt)),
  ]);
  const levels = await levelsFor(m.user.id, m.org.id, reports);

  const cards: ProjectCard[] = [
    ...proposals.map((r): ProjectCard => ({
      id: r.id, kind: "proposal", title: r.title, theme: r.theme, lang: r.lang,
      updatedAt: r.updatedAt, ownerId: r.ownerId, ownerName: r.owner || r.ownerEmail || "",
      status: { kind: "proposal", published: Boolean(r.pub), opens: 0 },
    })),
    ...reports.filter((r) => levels.get(r.id)).map((r): ProjectCard => ({
      id: r.id, kind: r.kind === "page" ? "page" : "report", title: r.title, theme: r.theme, lang: r.lang,
      updatedAt: r.updatedAt, ownerId: r.ownerId, ownerName: r.owner || r.ownerEmail || "",
      status: { kind: "report", departmentId: r.departmentId, department: r.department, period: r.period, submitted: Boolean(r.submittedAt) },
    })),
  ];
  return cards.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** Fills the open counts of the published proposals among the cards about to be shown. */
export async function withOpens(cards: ProjectCard[]): Promise<ProjectCard[]> {
  const ids = cards.filter((c) => c.status.kind === "proposal" && c.status.published).map((c) => c.id);
  if (ids.length === 0) return cards;
  const rows = await db.select({ deckId: publications.deckId, opens: count(visits.id) })
    .from(publications).innerJoin(visits, eq(visits.publicationId, publications.id))
    .where(inArray(publications.deckId, ids)).groupBy(publications.deckId);
  const opens = new Map(rows.map((r) => [r.deckId, Number(r.opens)]));
  return cards.map((c) => (c.status.kind === "proposal" && opens.has(c.id) ? { ...c, status: { ...c.status, opens: opens.get(c.id)! } } : c));
}
