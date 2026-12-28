import { NextResponse, type NextRequest } from "next/server";
import { exchange } from "@/lib/connect/connections";
import { formFields } from "@/lib/connect/form";

export const dynamic = "force-dynamic";
const HEADERS = { "cache-control": "no-store" };

/** Where an app trades the code of a consent, or its last refresh token, for the next tokens. */
export async function POST(req: NextRequest) {
  const form = await formFields(req);
  const got = form ? await exchange(form, req.headers) : { error: "invalid_request" };
  if ("wait" in got) return NextResponse.json({ error: "temporarily_unavailable" }, { status: 429, headers: { ...HEADERS, "retry-after": String(got.wait * 60) } });
  return NextResponse.json(got, { status: "error" in got ? 400 : 200, headers: HEADERS });
}
