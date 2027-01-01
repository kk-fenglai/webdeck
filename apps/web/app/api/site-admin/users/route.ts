import { NextRequest, NextResponse } from "next/server";
import { requireSiteAdminApi } from "@/lib/site-admin";
import { searchSiteAdminUsers } from "@/lib/site-admin-data";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const gate = await requireSiteAdminApi();
  if (gate.status === 404) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
  if (gate.status !== 200) return NextResponse.json({ error: "2FA required" }, { status: 403, headers: NO_STORE });

  const q = request.nextUrl.searchParams.get("q") ?? "";
  const { users, hasMore } = await searchSiteAdminUsers(q);
  return NextResponse.json({ users, hasMore }, { status: 200, headers: NO_STORE });
}
