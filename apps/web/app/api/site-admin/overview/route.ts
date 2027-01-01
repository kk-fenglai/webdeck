import { NextRequest, NextResponse } from "next/server";
import { requireSiteAdminApi } from "@/lib/site-admin";
import { getSiteAdminOverview } from "@/lib/site-admin-data";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(_request: NextRequest) {
  const gate = await requireSiteAdminApi();
  if (gate.status === 404) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  if (gate.status !== 200) return NextResponse.json({ error: "2FA required" }, { status: 403, headers: NO_STORE });

  const data = await getSiteAdminOverview();
  return NextResponse.json(data, { status: 200, headers: NO_STORE });
}
