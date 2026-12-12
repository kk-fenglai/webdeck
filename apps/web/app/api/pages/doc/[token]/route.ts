import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckVersions, pageImages, publications } from "@/lib/db/schema";
import { serveDoc, type DocLoader } from "@/lib/pages/doc";

export const dynamic = "force-dynamic";

const load: DocLoader = {
  async version(versionId) {
    const [v] = await db.select({ html: deckVersions.html, deckId: deckVersions.deckId }).from(deckVersions)
      .innerJoin(decks, eq(decks.id, deckVersions.deckId))
      .where(and(eq(deckVersions.id, versionId), eq(decks.kind, "page"))).limit(1);
    return v ?? null;
  },
  async publication(id) {
    const [p] = await db.select({ revokedAt: publications.revokedAt, expiresAt: publications.expiresAt, versionId: publications.versionId })
      .from(publications).where(eq(publications.id, id)).limit(1);
    return p ?? null;
  },
  async ownedImages(deckId, ids) {
    const rows = await db.select({ id: pageImages.id }).from(pageImages).where(and(eq(pageImages.deckId, deckId), inArray(pageImages.id, ids)));
    return rows.map((r) => r.id);
  },
};

/** One free page version, framed by the reader and the studio preview; the sandboxed frame sends no cookies. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  return serveDoc((await ctx.params).token, load);
}
