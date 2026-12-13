import { count, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, departments, publications, users, visits } from "@/lib/db/schema";
import { isSlides } from "@/lib/kinds";
import { levelsFor } from "@/lib/slides/permissions";
import type { Membership } from "@/lib/tenant";
import type { ProjectCard } from "@/lib/projects";

/** Every project the user may open, without content: cards are filtered in memory, covers load per card. */
export async function loadProjects(m: Membership): Promise<ProjectCard[]> {
  const rows = await db.select({
    id: decks.id, orgId: decks.orgId, kind: decks.kind, title: decks.title, theme: decks.theme, lang: decks.lang,
    updatedAt: decks.updatedAt, ownerId: decks.ownerId, departmentId: decks.departmentId, visibility: decks.visibility,
    period: decks.period, submittedAt: decks.submittedAt, owner: users.name, ownerEmail: users.email,
    department: departments.name, pub: publications.id, revokedAt: publications.revokedAt,
  })
    .from(decks).innerJoin(users, eq(users.id, decks.ownerId))
    .leftJoin(departments, eq(departments.id, decks.departmentId)).leftJoin(publications, eq(publications.deckId, decks.id))
    .where(eq(decks.orgId, m.org.id)).orderBy(desc(decks.updatedAt));
  const levels = await levelsFor(m.user.id, m.org.id, rows);
  return rows.filter((r) => levels.get(r.id)).map((r): ProjectCard => ({
    id: r.id, kind: isSlides(r.kind) ? "slides" : "page", title: r.title, theme: r.theme, lang: r.lang,
    updatedAt: r.updatedAt, ownerId: r.ownerId, ownerName: r.owner || r.ownerEmail || "",
    departmentId: r.departmentId, department: r.department, period: r.period, submitted: Boolean(r.submittedAt),
    published: Boolean(r.pub && !r.revokedAt), opens: 0,
  }));
}

/** Fills the open counts of the published projects among the cards about to be shown. */
export async function withOpens(cards: ProjectCard[]): Promise<ProjectCard[]> {
  const ids = cards.filter((c) => c.published).map((c) => c.id);
  if (ids.length === 0) return cards;
  const rows = await db.select({ deckId: publications.deckId, opens: count(visits.id) })
    .from(publications).innerJoin(visits, eq(visits.publicationId, publications.id))
    .where(inArray(publications.deckId, ids)).groupBy(publications.deckId);
  const opens = new Map(rows.map((r) => [r.deckId, Number(r.opens)]));
  return cards.map((c) => (opens.has(c.id) ? { ...c, opens: opens.get(c.id)! } : c));
}
