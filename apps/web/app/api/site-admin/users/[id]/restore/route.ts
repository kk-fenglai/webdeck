import { NextRequest, NextResponse } from "next/server";
import { restoreUser } from "@/lib/account-status";
import { fromOurPage } from "@/lib/connect/request";
import { CommitUnknown, logFailure } from "@/lib/errors";
import { requireSiteAdminApi } from "@/lib/site-admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireSiteAdminApi();
  if (auth.status === 404) return new NextResponse(null, { status: 404 });
  if (auth.status === 403) return NextResponse.json({ error: "2fa_required" }, { status: 403 });
  const contentType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!fromOurPage(req.headers) || contentType !== "application/json") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as { reason?: unknown } | null;
  if (body?.reason !== undefined && body?.reason !== null && typeof body.reason !== "string") {
    return NextResponse.json({ error: "invalid_reason" }, { status: 400 });
  }
  const reason = typeof body?.reason === "string" ? body.reason : "";
  const { id } = await ctx.params;

  try {
    const result = await restoreUser(auth.user, id, reason);
    switch (result.status) {
      case "invalid_reason":
        return NextResponse.json({ error: "invalid_reason" }, { status: 400 });
      case "not_found":
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      case "already_active":
        return NextResponse.json({ error: "already_active" }, { status: 409 });
      case "ok":
        return NextResponse.json(
          { ok: true, logId: result.logId },
          { headers: { "cache-control": "no-store" } },
        );
    }
  } catch (e) {
    logFailure("site-admin restore", e);
    if (e instanceof CommitUnknown) return NextResponse.json({ error: "commit_unknown" }, { status: 503 });
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
}
