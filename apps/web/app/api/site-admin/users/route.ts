import { NextRequest, NextResponse } from "next/server";
import { requireSiteAdminApi } from "@/lib/site-admin";
import { searchSiteAdminUsers } from "@/lib/site-admin-data";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const gate = await requireSiteAdminApi();
  if (gate.status !== 200) return NextResponse.json({ error: gate.status === 404 ? "Not found" : "2FA required" }, { status: gate.status, headers: NO_STORE });

  const q = request.nextUrl.searchParams.get("q") ?? "";
  const users = await searchSiteAdminUsers(q);
  return NextResponse.json({ users }, { status: 200, headers: NO_STORE });
}
