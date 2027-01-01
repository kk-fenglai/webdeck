import { NextRequest, NextResponse } from "next/server";
import { currentSiteAdminUser, sendSiteAdminOtp } from "@/lib/site-admin";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function POST(request: NextRequest) {
  const user = await currentSiteAdminUser();
  if (!user) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });

  const result = await sendSiteAdminOtp(user, request.headers);
  if (result.ok) return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
  if (result.reason === "rate_limited") {
    return NextResponse.json({ ok: false, reason: result.reason, waitMinutes: result.waitMinutes }, { status: 429, headers: NO_STORE });
  }
  return NextResponse.json({ ok: false, reason: result.reason }, { status: 502, headers: NO_STORE });
}
