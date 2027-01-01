import { NextRequest, NextResponse } from "next/server";
import { getTimeZone } from "@/lib/i18n/server";
import { requireSiteAdminApi } from "@/lib/site-admin";
import { getSiteAdminAiCost } from "@/lib/site-admin-data";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const gate = await requireSiteAdminApi();
  if (gate.status === 404) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  if (gate.status !== 200) return NextResponse.json({ error: "2FA required" }, { status: 403, headers: NO_STORE });

  const rawDays = Number(request.nextUrl.searchParams.get("days"));
  const days = Number.isFinite(rawDays) && rawDays >= 1 ? Math.min(365, Math.floor(rawDays)) : 30;
  const timeZone = await getTimeZone();
  const data = await getSiteAdminAiCost(timeZone, days);
  return NextResponse.json(data, { status: 200, headers: NO_STORE });
}
