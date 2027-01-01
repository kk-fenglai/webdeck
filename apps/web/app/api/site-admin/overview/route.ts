import { NextRequest, NextResponse } from "next/server";
import { requireSiteAdminApi } from "@/lib/site-admin";
import { getSiteAdminOverview } from "@/lib/site-admin-data";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(_request: NextRequest) {
  const gate = await requireSiteAdminApi();
  if (gate.status !== 200) return NextResponse.json({ error: gate.status === 404 ? "Not found" : "2FA required" }, { status: gate.status, headers: NO_STORE });

  const data = await getSiteAdminOverview();
  return NextResponse.json(data, { status: 200, headers: NO_STORE });
}
