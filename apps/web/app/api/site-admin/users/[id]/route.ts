import { NextRequest, NextResponse } from "next/server";
import { requireSiteAdminApi } from "@/lib/site-admin";
import { getSiteAdminUserDetail } from "@/lib/site-admin-data";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const gate = await requireSiteAdminApi();
  if (gate.status === 404) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  if (gate.status !== 200) return NextResponse.json({ error: "2FA required" }, { status: 403, headers: NO_STORE });

  const { id } = await context.params;
  const detail = await getSiteAdminUserDetail(id);
  if (!detail) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  return NextResponse.json(detail, { status: 200, headers: NO_STORE });
}
