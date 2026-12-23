import { NextRequest, NextResponse } from "next/server";
import { currentProject, currentUser } from "@/lib/tenant";
import { requireLevel } from "@/lib/slides/permissions";
import { lockView, type LockView } from "@/lib/pages/lock";

export const dynamic = "force-dynamic";

/**
 * Whether the AI is writing a page or slides and for whom, polled by its studio: "free", "mine" or "held" (with the holder's display name when they
 * have one), the current version, so other viewers reload when a turn saves, and when the page was last changed.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const m = await currentProject(id);
  if (!m) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { deck } = m;
  try {
    await requireLevel(m.user.id, m.org.id, deck, "view");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  return NextResponse.json(
    { ...(await lockView(deck, m.user.id)), changedAt: deck.updatedAt.toISOString() } satisfies LockView,
    { headers: { "cache-control": "no-store" } },
  );
}
