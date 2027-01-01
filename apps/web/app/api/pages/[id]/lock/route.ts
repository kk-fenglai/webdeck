import { NextRequest, NextResponse } from "next/server";
import { currentProject, currentUser } from "@/lib/tenant";
import { requireLevel } from "@/lib/slides/permissions";
import { activeTurnMessageId, lockView, messageArrivedAfter, stopLock, turnStatusOf, type LockView, type StoppedMessage, type TurnStatus } from "@/lib/pages/lock";
import { msg, type Refused } from "@/lib/i18n/errors";

export const dynamic = "force-dynamic";

export type StopLockResponse = {
  stopped: boolean;
  versionId: string | null;
  changedAt: string;
  message: StoppedMessage | null;
  turnStatus?: TurnStatus;
};

/**
 * Whether the AI is writing a page or slides and for whom, polled by its studio: "free", "mine" or "held" (with the holder's display name when they
 * have one), the current version, so other viewers reload when a turn saves, and when the page was last changed.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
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

  const view = await lockView(deck, m.user.id);
  const messageId = view.state === "mine" && deck.lockedUntil ? await activeTurnMessageId(deck.id, m.user.id, deck.lockedUntil) : undefined;
  const queriedMessageId = req.nextUrl.searchParams.get("messageId")?.trim() || null;
  const turnStatus = queriedMessageId && view.state !== "mine" ? await turnStatusOf(deck.id, queriedMessageId) : undefined;
  const sha = req.nextUrl.searchParams.get("sha")?.trim() || null;
  const after = req.nextUrl.searchParams.get("after")?.trim() || null;
  const arrived = sha && /^[0-9a-f]{64}$/i.test(sha) ? await messageArrivedAfter(deck.id, m.user.id, after, sha) : undefined;

  return NextResponse.json(
    {
      ...view,
      ...(messageId ? { messageId } : {}),
      ...(turnStatus ? { turnStatus } : {}),
      ...(arrived !== undefined ? { arrived } : {}),
      changedAt: deck.updatedAt.toISOString(),
    } satisfies LockView,
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * Stops the current user's running AI turn on this page or slides. Works across server instances by clearing the DB
 * lock atomically (serialized against in-flight saves) and aborting any local turn controller. Refuses with 403 when
 * another user holds the lock.
 */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const m = await currentProject(id);
  if (!m) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { deck } = m;
  try {
    await requireLevel(m.user.id, m.org.id, deck, "edit");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as { token?: unknown; messageId?: unknown } | null;
  const rawToken = req.nextUrl.searchParams.get("token") ?? body?.token;
  const token = typeof rawToken === "string" && rawToken.trim() ? new Date(rawToken) : null;
  if (!token || Number.isNaN(token.getTime())) return NextResponse.json({ error: "bad request" }, { status: 400 });

  const rawMessageId = req.nextUrl.searchParams.get("messageId") ?? body?.messageId;
  const messageId = typeof rawMessageId === "string" && rawMessageId.trim() ? rawMessageId.trim() : undefined;

  const result = await stopLock(deck.id, m.user.id, token, messageId ? { messageId } : {});
  if (result.status === "missing") return NextResponse.json({ error: "not found" }, { status: 404 });
  if (result.status === "forbidden") return NextResponse.json({ error: msg("turn.stopOther") } satisfies Refused, { status: 403 });
  return NextResponse.json(
    {
      stopped: result.status === "stopped",
      versionId: result.versionId,
      changedAt: result.changedAt,
      message: result.status === "stopped" ? result.message : null,
      ...(result.status === "already_free" && result.turnStatus ? { turnStatus: result.turnStatus } : {}),
    } satisfies StopLockResponse,
    { headers: { "cache-control": "no-store" } },
  );
}
