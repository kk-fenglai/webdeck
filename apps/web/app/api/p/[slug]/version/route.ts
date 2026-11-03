import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { publications } from "@/lib/db/schema";

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const [pub] = await db.select({ version: publications.version, revokedAt: publications.revokedAt }).from(publications).where(eq(publications.slug, slug)).limit(1);
  if (!pub) return NextResponse.json({ version: null }, { status: 404, headers: { "cache-control": "no-store" } });
  return NextResponse.json({ version: pub.revokedAt ? 0 : pub.version }, { headers: { "cache-control": "no-store" } });
}
