import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { publications } from "@/lib/db/schema";
import { closedReason } from "@/lib/gate";
import { readBeacon, recordBeacon } from "@/lib/visits";

const answer = (status: number) => NextResponse.json({ ok: status === 200 }, { status });

/**
 * For pages that were open when /p/<slug>/visit was released: they go on reporting here, without a pass. They add to the
 * visit they have, whose random ID only they know, and start none. Delete this route 30 days after that release.
 */
export async function POST(req: NextRequest) {
  const body = readBeacon(await req.text());
  if (!body || typeof body.slug !== "string" || typeof body.sid !== "string") return answer(400);
  const [pub] = await db.select().from(publications).where(eq(publications.slug, body.slug)).limit(1);
  if (!pub) return answer(404);
  if (closedReason(pub)) return answer(410);
  return answer(await recordBeacon(pub.id, body.sid.slice(0, 64), body, req.headers, null));
}
