import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks } from "@/lib/db/schema";
import { currentMembership } from "@/lib/tenant";
import { requireLevel } from "@/lib/slides/permissions";
import { lockView } from "@/lib/pages/lock";

export const dynamic = "force-dynamic";

/**
 * Whether the AI is writing a page or slides and for whom, polled by its studio: "free", "mine" or "held" (with the holder's display name when they
 * have one), and the current version, so other viewers reload when a turn saves.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await currentMembership();
  if (!m) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck) return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, deck, "view");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  return NextResponse.json(
    await lockView(deck, m.user.id),
    { headers: { "cache-control": "no-store" } },
  );
}
