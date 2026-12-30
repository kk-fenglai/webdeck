import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { pageImages, publications } from "@/lib/db/schema";
import { logFailure } from "@/lib/errors";
import { closedReason } from "@/lib/gate";
import { getObject } from "@/lib/storage";
import { rasterMime } from "@/lib/pages/image-bytes";
import { verifyImageToken } from "@/lib/pages/image-url";

export const dynamic = "force-dynamic";

const MAX_CACHE_SECONDS = 24 * 60 * 60;

const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

/** Whether the link is live. Any version counts: a reader with the page open keeps its images after a republish. */
async function isLive(publicationId: string) {
  const [pub] = await db.select({ revokedAt: publications.revokedAt, expiresAt: publications.expiresAt }).from(publications).where(eq(publications.id, publicationId)).limit(1);
  return !!pub && closedReason(pub) === null;
}

/**
 * One page image. Requested by a sandboxed page with no cookies, so the signed token is the only credential. A reader's
 * token names its publication and stops working with it; a studio preview's names none.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const grant = await verifyImageToken((await ctx.params).token);
  if (!grant) return notFound();
  const [[img], live] = await Promise.all([
    db.select().from(pageImages).where(eq(pageImages.id, grant.id)).limit(1),
    grant.pub === undefined || isLive(grant.pub),
  ]);
  const mime = rasterMime(img?.mime);
  if (!live || !img || !mime) return notFound();
  let obj: Awaited<ReturnType<typeof getObject>>;
  try {
    obj = await getObject(img.key);
  } catch (e) {
    logFailure("page image", e, { deck: img.deckId, file: img.id });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  if (!obj) return notFound();
  // The token's URL serves the same bytes for as long as it works, and loads in the same window sign the same token (imageTokenExp).
  const maxAge = Math.min(MAX_CACHE_SECONDS, Math.max(0, Math.floor((grant.exp - Date.now()) / 1000)));
  return new NextResponse(new Uint8Array(obj.data), {
    headers: {
      "content-type": mime, "content-disposition": "inline", "cache-control": `private, max-age=${maxAge}`,
      // Even if a non-raster file got stored, opening it directly runs nothing.
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
