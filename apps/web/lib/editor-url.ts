import { and, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db } from "./db";
import { decks, publications } from "./db/schema";
import { closedReason } from "./gate";
import type { DeckKind } from "./kinds";
import { accessFor } from "./slides/permissions";
import { recordOpen } from "./project-activity";
import { currentProject } from "./tenant";

/** No default link exists today. Never guess which audience to send a reader to. */
async function publicPath(id: string, kind: DeckKind) {
  const links = await db.select({
    slug: publications.slug, revokedAt: publications.revokedAt, expiresAt: publications.expiresAt,
  }).from(publications).innerJoin(decks, eq(decks.id, publications.deckId))
    .where(and(eq(decks.id, id), eq(decks.kind, kind)));
  const now = new Date();
  const live = links.filter(link => closedReason(link, now) === null);
  return live.length === 1 ? `/p/${live[0].slug}` : null;
}

/** Only for opening the studio. Actions still require their own signed-in project permission. */
export async function openStudio(id: string, kind: DeckKind) {
  const m = await currentProject(id);
  if (m?.deck.kind === kind) {
    const access = await accessFor(m.user.id, m.org.id, m.deck);
    if (access.level) {
      await recordOpen(m.user.id, m.deck.id);
      return { m, access: { ...access, level: access.level } };
    }
  }
  const path = await publicPath(id, kind);
  if (!path) notFound();
  redirect(path);
}
