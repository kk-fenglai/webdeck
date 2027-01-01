import { NextRequest, NextResponse } from "next/server";
import { currentSiteAdminUser, SITE_ADMIN_COOKIE, siteAdminCookieOptions } from "@/lib/site-admin";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  const user = await currentSiteAdminUser();
  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });

  const response = NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  response.cookies.set(SITE_ADMIN_COOKIE, "", { ...siteAdminCookieOptions(request.headers), maxAge: 0 });
  return response;
}
