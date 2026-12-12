import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks, deckVersions, pageImages } from "@/lib/db/schema";
import { servedPage } from "@/lib/pages/doc";
import { pageHeaders } from "@/lib/pages/frame";
import { verifyDocToken } from "@/lib/pages/image-url";
import { allImageIds } from "@/lib/pages/slots";
import { appUrl } from "@/lib/urls";

export const dynamic = "force-dynamic";

const page = (body: string, status = 200) => new Response(body, { status, headers: pageHeaders(appUrl("")) });

/**
 * One free page version, framed by the reader and the studio preview. The sandboxed frame sends no cookies, so the signed
 * token is the only credential, and every response carries the page CSP, whatever happens.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    const claim = await verifyDocToken((await ctx.params).token);
    if (!claim) return page("Not found", 404);
    const [v] = await db.select({ html: deckVersions.html, deckId: deckVersions.deckId }).from(deckVersions)
      .innerJoin(decks, eq(decks.id, deckVersions.deckId))
      .where(and(eq(deckVersions.id, claim.versionId), eq(decks.kind, "page"))).limit(1);
    if (!v) return page("Not found", 404);
    const ids = allImageIds(v.html);
    const owned = ids.length
      ? await db.select({ id: pageImages.id }).from(pageImages).where(and(eq(pageImages.deckId, v.deckId), inArray(pageImages.id, ids)))
      : [];
    return page(await servedPage(v.html, new Set(owned.map((r) => r.id)), claim));
  } catch (e) {
    console.error("[webdeck] page doc", e);
    return page("Error", 500);
  }
}
