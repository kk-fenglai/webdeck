import { and, eq, desc } from "drizzle-orm";
import { splitSlides } from "@webdeck/deck";
import { db } from "@/lib/db";
import { decks, departments, users } from "@/lib/db/schema";
import { deckListForOrg } from "@/lib/analytics";
import { levelFor } from "@/lib/reports/permissions";
import type { requireMembership } from "@/lib/tenant";
import type { ProjectCard } from "@/lib/projects";

type Membership = Awaited<ReturnType<typeof requireMembership>>;

const LIMIT = 60;

function coverOf(markdown: string): string {
  const fm = markdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/);
  const head = fm ? fm[0] : "";
  const first = splitSlides(markdown.slice(head.length))[0] ?? "";
  return head + first;
}

export async function loadProjects(m: Membership): Promise<ProjectCard[]> {
  const [proposals, reports] = await Promise.all([
    deckListForOrg(m.org.id),
    db.select({ deck: decks, department: departments.name, owner: users.name, ownerEmail: users.email })
      .from(decks).innerJoin(users, eq(users.id, decks.ownerId)).leftJoin(departments, eq(departments.id, decks.departmentId))
      .where(and(eq(decks.orgId, m.org.id), eq(decks.kind, "report")))
      .orderBy(desc(decks.updatedAt)).limit(LIMIT * 2),
  ]);
  const levels = await Promise.all(reports.map((r) => levelFor(m.user.id, m.org.id, r.deck)));

  const cards: ProjectCard[] = [
    ...proposals.map((r): ProjectCard => ({
      id: r.deck.id, kind: "proposal", title: r.deck.title, theme: r.deck.theme, lang: r.deck.lang,
      updatedAt: r.deck.updatedAt, ownerId: r.deck.ownerId, ownerName: r.owner || r.ownerEmail || "",
      cover: coverOf(r.deck.markdown),
      status: { kind: "proposal", published: Boolean(r.pub), opens: r.opens ?? 0 },
    })),
    ...reports.filter((_, i) => levels[i]).map(({ deck, department, owner, ownerEmail }): ProjectCard => ({
      id: deck.id, kind: "report", title: deck.title, theme: deck.theme, lang: deck.lang,
      updatedAt: deck.updatedAt, ownerId: deck.ownerId, ownerName: owner || ownerEmail || "",
      cover: coverOf(deck.markdown),
      status: { kind: "report", departmentId: deck.departmentId, department, period: deck.period, submitted: Boolean(deck.submittedAt) },
    })),
  ];
  return cards.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, LIMIT);
}
