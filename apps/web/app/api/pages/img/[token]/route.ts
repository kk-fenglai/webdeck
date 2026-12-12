import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { pageImages } from "@/lib/db/schema";
import { getObject } from "@/lib/storage";
import { rasterMime } from "@/lib/pages/image-bytes";
import { verifyImageToken } from "@/lib/pages/image-url";

export const dynamic = "force-dynamic";

const notFound = () => NextResponse.json({ error: "not found" }, { status: 404 });

/** One page image. Requested by a sandboxed page with no cookies, so the signed token is the only credential. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const id = await verifyImageToken((await ctx.params).token);
  if (!id) return notFound();
  const [img] = await db.select().from(pageImages).where(eq(pageImages.id, id)).limit(1);
  const mime = rasterMime(img?.mime);
  if (!img || !mime) return notFound();
  const obj = await getObject(img.key);
  if (!obj) return notFound();
  return new NextResponse(new Uint8Array(obj.data), {
    headers: {
      "content-type": mime, "content-disposition": "inline", "cache-control": "private, max-age=3600",
      // Even if a non-raster file got stored, opening it directly runs nothing.
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
