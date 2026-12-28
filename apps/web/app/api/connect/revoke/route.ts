import type { NextRequest } from "next/server";
import { signOutApp } from "@/lib/connect/connections";
import { formFields } from "@/lib/connect/form";

export const dynamic = "force-dynamic";

/** RFC 7009: an app gives up its connection. The answer is the same for a token nobody has. */
export async function POST(req: NextRequest) {
  const token = (await formFields(req))?.("token");
  if (token) await signOutApp(token);
  return new Response(null, { status: token ? 200 : 400, headers: { "cache-control": "no-store" } });
}
