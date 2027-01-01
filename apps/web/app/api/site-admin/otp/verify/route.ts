import { NextRequest, NextResponse } from "next/server";
import { currentSiteAdminUser, SITE_ADMIN_COOKIE, siteAdminCookieOptions, verifySiteAdminOtp } from "@/lib/site-admin";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  const user = await currentSiteAdminUser();
  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });

  let code = "";
  try {
    const body = (await request.json()) as { code?: unknown };
    code = typeof body?.code === "string" ? body.code : "";
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid" }, { status: 400, headers: NO_STORE });
  }

  const result = await verifySiteAdminOtp(user, code);
  if (!result.ok) {
    const status = result.reason === "invalidated" ? 429 : 400;
    return NextResponse.json(result, { status, headers: NO_STORE });
  }

  const response = NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  response.cookies.set(SITE_ADMIN_COOKIE, result.cookieValue, siteAdminCookieOptions(request.headers));
  return response;
}
