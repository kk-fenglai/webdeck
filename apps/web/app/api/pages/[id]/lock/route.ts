import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { decks } from "@/lib/db/schema";
import { currentMembership } from "@/lib/tenant";
import { requireLevel } from "@/lib/reports/permissions";
import { lockHolderName, lockState } from "@/lib/pages/lock";

export const dynamic = "force-dynamic";

/**
 * Who is editing a free page, polled by its studio: "free", "mine" or "held" (with the holder's display name when they
 * have one), and the current version, so other viewers reload when a turn saves.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const m = await currentMembership();
  if (!m) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const [deck] = await db.select().from(decks).where(and(eq(decks.id, id), eq(decks.orgId, m.org.id))).limit(1);
  if (!deck || deck.kind !== "page") return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    await requireLevel(m.user.id, m.org.id, deck, "view");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const state = lockState(deck, m.user.id, new Date());
  const name = typeof state === "object" ? await lockHolderName(deck.id) : null;
  return NextResponse.json(
    { state: typeof state === "object" ? "held" : state, ...(name ? { name } : {}), versionId: deck.currentVersionId },
    { headers: { "cache-control": "no-store" } },
  );
}
