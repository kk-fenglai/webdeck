import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { publications } from "@/lib/db/schema";
import { closedReason, readerGate } from "@/lib/gate";
import { verifyVisitToken } from "@/lib/pages/image-url";
import { readBeacon, recordBeacon } from "@/lib/visits";

const answer = (status: number) => NextResponse.json({ ok: status === 200 }, { status });

/**
 * What the page around a public link reports about its visit. The pass shows that the page was opened, and names the
 * visit. The address is below /p/<slug>, so the link's gate cookies come along and the gate is judged anew each time.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const body = readBeacon(await req.text());
  if (!body) return answer(400);
  const pass = typeof body.token === "string" ? await verifyVisitToken(body.token) : null;
  if (!pass) return answer(403);
  const [pub] = await db.select().from(publications).where(eq(publications.slug, slug)).limit(1);
  if (!pub || pub.id !== pass.pub) return answer(403);
  if (closedReason(pub)) return answer(410);
  const jar = await cookies();
  const gate = await readerGate(slug, pub, (name) => jar.get(name)?.value);
  if (gate.blocked) return answer(401);
  return answer(await recordBeacon(pub.id, pass.sid, body, req.headers, gate));
}
