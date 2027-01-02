import { NextRequest, NextResponse } from "next/server";
import { requireSiteAdminApi } from "@/lib/site-admin";
import { getSiteAdminLogs } from "@/lib/site-admin-data";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireSiteAdminApi();
  if (auth.status === 404) return new NextResponse(null, { status: 404 });
  if (auth.status === 403) return NextResponse.json({ error: "2fa_required" }, { status: 403 });

  const sp = req.nextUrl.searchParams;
  const targetUserId = sp.get("userId") || undefined;
  const rawLimit = Number(sp.get("limit") ?? "100");
  const limit = Number.isFinite(rawLimit) ? rawLimit : 100;
  const logs = await getSiteAdminLogs({ targetUserId, limit });
  return NextResponse.json({ logs }, { headers: { "cache-control": "no-store" } });
}
